// Durable Object «Учётные записи»: один объект на весь чат (ADR-0016). Пользователи, сессии отдельной
// таблицей (SEC-16), владельцы разговоров и счётчик сообщений за день. Переписки здесь нет.
// Каждый метод RPC синхронный: одновременные запросы не обходят лимит и не затирают друг друга.
// Значения передаются в sql.exec параметрами, SQL без склейки текста (SEC-04).

import { DurableObject } from 'cloudflare:workers';
import {
  DAY_MS,
  OPEN_CHAT_LIMIT,
  OWNER_RECORD_MS,
  PENDING_CHAT_MS,
  SESSION_MS,
  nextReset,
  utcDay,
} from '../domain/account-rules.js';
import { USERS_PER_PAGE, cursorOf, matchesQuery, parseCursor } from '../domain/user-search.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     sub TEXT PRIMARY KEY,
     email TEXT NOT NULL,
     name TEXT,
     first_login_at INTEGER NOT NULL,
     last_login_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS sessions (
     token_hash TEXT PRIMARY KEY,
     sub TEXT NOT NULL,
     expires_at INTEGER NOT NULL
   )`,
  // last_message_at пуст, пока в разговоре нет сохранённого ответа: такой разговор не открывается.
  `CREATE TABLE IF NOT EXISTS conversations (
     id TEXT PRIMARY KEY,
     sub TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     last_message_at INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS conversations_sub ON conversations (sub, last_message_at)`,
  `CREATE TABLE IF NOT EXISTS daily_messages (
     sub TEXT NOT NULL,
     day TEXT NOT NULL,
     count INTEGER NOT NULL,
     PRIMARY KEY (sub, day)
   )`,
];

const MAX_LISTED_CONVERSATIONS = 500;
// Идентификатор записи для админки: sub Google в адреса запросов не попадает (FR-206).
const NEW_USER_ID = 'lower(hex(randomblob(16)))';

export class Accounts extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    for (const statement of SCHEMA) this.#run(statement);
    this.#addUserIds();
    this.#addClosedAt();
  }

  // Записи до docs/specs/user-chats.md созданы без id.
  #addUserIds() {
    const columns = this.#run("SELECT name FROM pragma_table_info('users')");
    if (!columns.some(({ name }) => name === 'id'))
      this.#run('ALTER TABLE users ADD COLUMN id TEXT');
    this.#run(`UPDATE users SET id = ${NEW_USER_ID} WHERE id IS NULL`);
    this.#run('CREATE UNIQUE INDEX IF NOT EXISTS users_id ON users (id)');
  }

  // Записи до docs/specs/chat-tabs.md: открытыми остаются три последних чата каждого (FR-279).
  #addClosedAt() {
    const columns = this.#run("SELECT name FROM pragma_table_info('conversations')");
    if (columns.some(({ name }) => name === 'closed_at')) return;
    this.#run('ALTER TABLE conversations ADD COLUMN closed_at INTEGER');
    this.#run(
      `UPDATE conversations SET closed_at = ? WHERE id IN (
         SELECT id FROM (
           SELECT id, ROW_NUMBER() OVER (
             PARTITION BY sub ORDER BY COALESCE(last_message_at, created_at) DESC, id
           ) AS place FROM conversations
         ) WHERE place > ?
       )`,
      Date.now(),
      OPEN_CHAT_LIMIT,
    );
  }

  #run(query, ...bindings) {
    return this.ctx.storage.sql.exec(query, ...bindings).toArray();
  }

  // Просроченное удаляется при входе любого пользователя: отдельный будильник не нужен.
  #purge(now) {
    this.#run('DELETE FROM sessions WHERE expires_at <= ?', now);
    this.#run('DELETE FROM daily_messages WHERE day < ?', utcDay(now));
    this.#run(
      'DELETE FROM conversations WHERE COALESCE(last_message_at, created_at) <= ?',
      now - OWNER_RECORD_MS,
    );
  }

  // RPC: вход. Почта и имя обновляются, sub не меняется (FR-180). Возвращает { isNew }.
  startSession({ sub, email, name }, tokenHash) {
    const now = Date.now();
    return this.ctx.storage.transactionSync(() => {
      this.#purge(now);
      const [known] = this.#run('SELECT 1 FROM users WHERE sub = ?', sub);
      this.#run(
        `INSERT INTO users (sub, email, name, first_login_at, last_login_at, id)
         VALUES (?, ?, ?, ?, ?, ${NEW_USER_ID})
         ON CONFLICT (sub) DO UPDATE SET
           email = excluded.email, name = excluded.name, last_login_at = excluded.last_login_at`,
        sub,
        email,
        name,
        now,
        now,
      );
      this.#run('INSERT INTO sessions VALUES (?, ?, ?)', tokenHash, sub, now + SESSION_MS);
      return { isNew: !known };
    });
  }

  // RPC: пользователь действующей сессии { sub, email, name } или null.
  findSession(tokenHash) {
    const [user] = this.#run(
      `SELECT users.sub, users.email, users.name FROM sessions JOIN users USING (sub)
       WHERE token_hash = ? AND expires_at > ?`,
      tokenHash,
      Date.now(),
    );
    return user ?? null;
  }

  endSession(tokenHash) {
    this.#run('DELETE FROM sessions WHERE token_hash = ?', tokenHash);
  }

  // RPC: разговор с самым поздним сообщением или null (FR-184).
  latestConversation(sub) {
    const [row] = this.#run(
      `SELECT id FROM conversations WHERE sub = ? AND last_message_at > ? AND closed_at IS NULL
       ORDER BY last_message_at DESC LIMIT 1`,
      sub,
      Date.now() - OWNER_RECORD_MS,
    );
    return row?.id ?? null;
  }

  // Закрытый чат для пользователя не существует (FR-276).
  ownsConversation(sub, id) {
    return (
      this.#run(
        'SELECT 1 FROM conversations WHERE id = ? AND sub = ? AND closed_at IS NULL',
        id,
        sub,
      ).length > 0
    );
  }

  // RPC: идентификаторы открытых чатов по времени создания (FR-270).
  openConversations({ sub, retentionDays }) {
    return this.#run(
      `SELECT id FROM conversations
       WHERE sub = ? AND closed_at IS NULL AND last_message_at > ?
       ORDER BY created_at, id LIMIT ?`,
      sub,
      Date.now() - retentionDays * DAY_MS,
      OPEN_CHAT_LIMIT,
    ).map(({ id }) => id);
  }

  // RPC: закрыть чат (FR-276). Повтор не меняет время закрытия. false — чата нет или он чужой.
  closeConversation(sub, id) {
    const closed = this.#run(
      `UPDATE conversations SET closed_at = COALESCE(closed_at, ?)
       WHERE id = ? AND sub = ? RETURNING id`,
      Date.now(),
      id,
      sub,
    );
    return closed.length > 0;
  }

  // Свободного места для нового чата нет. Место занимают открытые чаты в пределах срока хранения и те,
  // где модель отвечает впервые. limit null — предела нет.
  #isChatLimitReached(sub, { limit, retentionDays }, now) {
    if (limit === null) return false;
    const [{ count }] = this.#run(
      `SELECT COUNT(*) AS count FROM conversations
       WHERE sub = ? AND closed_at IS NULL
         AND (last_message_at > ? OR (last_message_at IS NULL AND created_at > ?))`,
      sub,
      now - retentionDays * DAY_MS,
      now - PENDING_CHAT_MS,
    );
    return count >= limit;
  }

  forgetConversation(id) {
    this.#run('DELETE FROM conversations WHERE id = ?', id);
  }

  #sentOn(sub, day) {
    const [sent] = this.#run(
      'SELECT count FROM daily_messages WHERE sub = ? AND day = ?',
      sub,
      day,
    );
    return sent?.count ?? 0;
  }

  // RPC: до вызова модели. Место в дневном лимите занимается сразу, иначе одновременные сообщения
  // обошли бы его. limit null — без лимита. chats: { limit, retentionDays } — предел открытых чатов.
  // { status: 'ok', day } | { status: 'not_found' | 'chat_limit' } | { status: 'daily_limit', resetAt }.
  beginMessage({ sub, conversationId, isNew, limit, chats = { limit: null } }) {
    const now = Date.now();
    const day = utcDay(now);
    if (!isNew && !this.ownsConversation(sub, conversationId)) return { status: 'not_found' };
    if (limit !== null && this.#sentOn(sub, day) >= limit) {
      return { status: 'daily_limit', resetAt: new Date(nextReset(now)).toISOString() };
    }
    if (isNew && this.#isChatLimitReached(sub, chats, now)) return { status: 'chat_limit' };
    this.#run(
      `INSERT INTO daily_messages VALUES (?, ?, 1)
       ON CONFLICT (sub, day) DO UPDATE SET count = count + 1`,
      sub,
      day,
    );
    if (isNew) {
      this.#run(
        'INSERT INTO conversations (id, sub, created_at) VALUES (?, ?, ?)',
        conversationId,
        sub,
        now,
      );
    }
    return { status: 'ok', day };
  }

  // RPC: после ответа. Место в лимите остаётся занятым только у нового сохранённого ответа (FR-189).
  // isForgotten: чат удалили, пока модель отвечала, — владельца у сохранённой пары уже нет.
  finishMessage({ sub, conversationId, day, isSaved, isCounted }) {
    let isForgotten = false;
    if (isSaved) {
      const updated = this.#run(
        'UPDATE conversations SET last_message_at = ? WHERE id = ? RETURNING id',
        Date.now(),
        conversationId,
      );
      isForgotten = updated.length === 0;
    } else {
      this.#run(
        'DELETE FROM conversations WHERE id = ? AND last_message_at IS NULL',
        conversationId,
      );
    }
    if (isCounted) return { isForgotten };
    this.#run(
      'UPDATE daily_messages SET count = count - 1 WHERE sub = ? AND day = ? AND count > 0',
      sub,
      day,
    );
    return { isForgotten };
  }

  #findUser(userId) {
    return this.#run('SELECT sub FROM users WHERE id = ?', userId)[0];
  }

  // RPC: страница списка для админа (FR-195, FR-196). Число чатов — в пределах срока хранения.
  searchUsers({ query, cursor, retentionDays }) {
    const after = parseCursor(cursor);
    const found = this.#run(
      `SELECT id, sub, name, email, last_login_at AS lastLoginAt FROM users
       WHERE ? IS NULL OR (last_login_at, id) < (?, ?)
       ORDER BY last_login_at DESC, id DESC`,
      after?.id ?? null,
      after?.lastLoginAt ?? null,
      after?.id ?? null,
    ).filter((user) => matchesQuery(user, query));
    const users = found.slice(0, USERS_PER_PAGE).map((user) => {
      const [{ count }] = this.#run(
        'SELECT COUNT(*) AS count FROM conversations WHERE sub = ? AND last_message_at > ?',
        user.sub,
        Date.now() - retentionDays * DAY_MS,
      );
      return { ...user, conversationCount: count };
    });
    return { users, nextCursor: found.length > users.length ? cursorOf(users.at(-1)) : null };
  }

  // RPC: имена для статистики (docs/specs/statistics.md). Удалённых в ответе нет.
  findUsers(subs) {
    return subs.flatMap((sub) =>
      this.#run('SELECT sub, id, name, email FROM users WHERE sub = ?', sub),
    );
  }

  // RPC: чаты пользователя, сначала последние (FR-197); null — пользователя нет.
  listConversations({ userId, retentionDays }) {
    const user = this.#findUser(userId);
    if (!user) return null;
    return this.#run(
      `SELECT id, created_at AS startedAt, last_message_at AS lastMessageAt FROM conversations
       WHERE sub = ? AND last_message_at > ? ORDER BY last_message_at DESC LIMIT ?`,
      user.sub,
      Date.now() - retentionDays * DAY_MS,
      MAX_LISTED_CONVERSATIONS,
    );
  }

  // RPC: есть ли у чата владелец-пользователь; чаты проверки после выпуска сюда не входят.
  hasUserConversation(id) {
    return (
      this.#run('SELECT 1 FROM conversations JOIN users USING (sub) WHERE conversations.id = ?', id)
        .length > 0
    );
  }

  // RPC: начало удаления — сессии закрыты, новых сообщений не будет (FR-202).
  beginUserRemoval(userId, selfSub) {
    const user = this.#findUser(userId);
    if (!user) return { status: 'not_found' };
    if (user.sub === selfSub) return { status: 'self' };
    this.#run('DELETE FROM sessions WHERE sub = ?', user.sub);
    const rows = this.#run('SELECT id FROM conversations WHERE sub = ?', user.sub);
    return { status: 'ok', sub: user.sub, conversationIds: rows.map(({ id }) => id) };
  }

  // RPC: конец удаления. Запись исчезает, только когда у пользователя не осталось чатов.
  finishUserRemoval(userId, removedIds) {
    return this.ctx.storage.transactionSync(() => {
      for (const id of removedIds) this.forgetConversation(id);
      const user = this.#findUser(userId);
      if (!user) return { status: 'ok' };
      const left = this.#run('SELECT 1 FROM conversations WHERE sub = ? LIMIT 1', user.sub);
      if (left.length > 0) return { status: 'incomplete' };
      for (const table of ['sessions', 'daily_messages', 'users']) {
        this.#run(`DELETE FROM ${table} WHERE sub = ?`, user.sub);
      }
      return { status: 'ok' };
    });
  }
}
