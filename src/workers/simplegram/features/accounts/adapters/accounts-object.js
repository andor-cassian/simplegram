// Durable Object «Учётные записи»: один объект на весь чат (ADR-0016). Пользователи, сессии отдельной
// таблицей (SEC-16), владельцы разговоров и счётчик сообщений за день. Переписки здесь нет.
// Каждый метод RPC синхронный: одновременные запросы не обходят лимит и не затирают друг друга.
// Значения передаются в sql.exec параметрами, SQL без склейки текста (SEC-04).

import { DurableObject } from 'cloudflare:workers';
import { OWNER_RECORD_MS, SESSION_MS, nextReset, utcDay } from '../domain/account-rules.js';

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

export class Accounts extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    for (const statement of SCHEMA) this.#run(statement);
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
        `INSERT INTO users (sub, email, name, first_login_at, last_login_at) VALUES (?, ?, ?, ?, ?)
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
      `SELECT id FROM conversations WHERE sub = ? AND last_message_at > ?
       ORDER BY last_message_at DESC LIMIT 1`,
      sub,
      Date.now() - OWNER_RECORD_MS,
    );
    return row?.id ?? null;
  }

  ownsConversation(sub, id) {
    return this.#run('SELECT 1 FROM conversations WHERE id = ? AND sub = ?', id, sub).length > 0;
  }

  forgetConversation(id) {
    this.#run('DELETE FROM conversations WHERE id = ?', id);
  }

  // RPC: до вызова модели. Место в дневном лимите занимается сразу, иначе одновременные сообщения
  // обошли бы его. limit null — без лимита.
  // { status: 'ok', day } | { status: 'not_found' } | { status: 'daily_limit', resetAt }.
  beginMessage({ sub, conversationId, isNew, limit }) {
    const now = Date.now();
    const day = utcDay(now);
    if (!isNew && !this.ownsConversation(sub, conversationId)) return { status: 'not_found' };
    const [sent] = this.#run(
      'SELECT count FROM daily_messages WHERE sub = ? AND day = ?',
      sub,
      day,
    );
    if (limit !== null && (sent?.count ?? 0) >= limit) {
      return { status: 'daily_limit', resetAt: new Date(nextReset(now)).toISOString() };
    }
    this.#run(
      `INSERT INTO daily_messages VALUES (?, ?, 1)
       ON CONFLICT (sub, day) DO UPDATE SET count = count + 1`,
      sub,
      day,
    );
    if (isNew) {
      this.#run('INSERT INTO conversations VALUES (?, ?, ?, NULL)', conversationId, sub, now);
    }
    return { status: 'ok', day };
  }

  // RPC: после ответа. Место в лимите остаётся занятым только у нового сохранённого ответа (FR-189).
  finishMessage({ sub, conversationId, day, isSaved, isCounted }) {
    if (isSaved) {
      this.#run(
        'UPDATE conversations SET last_message_at = ? WHERE id = ?',
        Date.now(),
        conversationId,
      );
    } else {
      this.#run(
        'DELETE FROM conversations WHERE id = ? AND last_message_at IS NULL',
        conversationId,
      );
    }
    if (isCounted) return;
    this.#run(
      'UPDATE daily_messages SET count = count - 1 WHERE sub = ? AND day = ? AND count > 0',
      sub,
      day,
    );
  }
}
