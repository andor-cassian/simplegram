// Durable Object «Статистика»: один объект на весь чат (docs/specs/statistics.md). Строки вызовов
// модели без текста (FR-221). Отдельно от Accounts: запись идёт при каждом вызове модели и не должна
// задерживать проверку сессий. Значения передаются в sql.exec параметрами (SEC-04).

import { DurableObject } from 'cloudflare:workers';
import { CALLS_PER_PAGE, cursorOf, firstKeptDay, parseCursor } from '../domain/call-record.js';

const SCHEMA = [
  // input_tokens, output_tokens и neurons пусты, если usage нет. sub и conversation_id пусты у
  // удалённого пользователя.
  `CREATE TABLE IF NOT EXISTS calls (
     id TEXT PRIMARY KEY,
     at INTEGER NOT NULL,
     day TEXT NOT NULL,
     request_id TEXT NOT NULL,
     kind TEXT NOT NULL,
     model TEXT NOT NULL,
     outcome TEXT NOT NULL,
     input_tokens INTEGER,
     output_tokens INTEGER,
     neurons REAL,
     duration_ms INTEGER NOT NULL,
     sub TEXT,
     conversation_id TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS calls_day ON calls (day, at)`,
];

const TOTALS = 'COUNT(*) AS calls, COALESCE(SUM(neurons), 0) AS neurons';

export class Statistics extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    for (const statement of SCHEMA) this.#run(statement);
  }

  #run(query, ...bindings) {
    return this.ctx.storage.sql.exec(query, ...bindings).toArray();
  }

  // RPC: вызовы одного сообщения или одного сжатия памяти. Старое удаляется здесь же (FR-221).
  record(calls) {
    this.ctx.storage.transactionSync(() => {
      this.#run('DELETE FROM calls WHERE day < ?', firstKeptDay(Date.now()));
      for (const call of calls) {
        this.#run(
          `INSERT OR IGNORE INTO calls VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          call.id,
          call.at,
          call.day,
          call.requestId,
          call.kind,
          call.model,
          call.outcome,
          call.inputTokens,
          call.outputTokens,
          call.neurons,
          call.durationMs,
          call.sub,
          call.conversationId,
        );
      }
    });
  }

  // RPC: связь с удалённым пользователем стирается, числа остаются (AC-239).
  forgetUser(sub) {
    this.#run('UPDATE calls SET sub = NULL, conversation_id = NULL WHERE sub = ?', sub);
  }

  // RPC: то же для отдельных вызовов — их чат удалили, пока модель отвечала.
  unlink(ids) {
    for (const id of ids) {
      this.#run('UPDATE calls SET sub = NULL, conversation_id = NULL WHERE id = ?', id);
    }
  }

  // RPC: итоги дней, новые первыми (FR-215). Сообщение — запрос, в котором был вызов ответа.
  days() {
    return this.#run(
      `SELECT day, ${TOTALS},
              COUNT(DISTINCT CASE WHEN kind = 'reply' THEN request_id END) AS messages,
              SUM(neurons IS NULL) AS callsWithoutUsage,
              COALESCE(SUM(input_tokens), 0) AS inputTokens,
              COALESCE(SUM(output_tokens), 0) AS outputTokens
       FROM calls WHERE day >= ? GROUP BY day ORDER BY day DESC`,
      firstKeptDay(Date.now()),
    );
  }

  // RPC: расход дня по видам вызова и по пользователям (FR-216).
  day(day) {
    const totalsBy = (column) =>
      this.#run(
        `SELECT ${column}, ${TOTALS} FROM calls WHERE day = ?
         GROUP BY ${column} ORDER BY neurons DESC, calls DESC`,
        day,
      );
    return { kinds: totalsBy('kind'), people: totalsBy('sub') };
  }

  // RPC: страница вызовов дня, новые первыми (FR-217).
  calls({ day, cursor }) {
    const before = parseCursor(cursor);
    const rows = this.#run(
      `SELECT id, at, kind, model, outcome, input_tokens AS inputTokens,
              output_tokens AS outputTokens, neurons, duration_ms AS durationMs, sub
       FROM calls WHERE day = ? AND (? IS NULL OR (at, id) < (?, ?))
       ORDER BY at DESC, id DESC LIMIT ?`,
      day,
      before?.id ?? null,
      before?.at ?? null,
      before?.id ?? null,
      CALLS_PER_PAGE + 1,
    );
    const calls = rows.slice(0, CALLS_PER_PAGE);
    return { calls, nextCursor: rows.length > calls.length ? cursorOf(calls.at(-1)) : null };
  }

  // RPC: в каком разговоре лежит текст вызова: { conversationId | null } или null — вызова нет.
  findCall(id) {
    const [row] = this.#run('SELECT conversation_id AS conversationId FROM calls WHERE id = ?', id);
    return row ?? null;
  }
}
