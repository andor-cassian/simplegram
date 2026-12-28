// Таблицы SQLite Durable Object разговора (этап 6, ADR-0008): протокол всех пар, факты,
// индекс поиска FTS5 и состояние (метаданные и окно). Только этот модуль пишет SQL.
// Этап 9 (ADR-0011): факты пишет отдельная транзакция извлечения; устаревший факт помечается
// (outdated = 1) и не удаляется до удаления разговора (FR-98).
// Этап 10 (ADR-0012): у пары и факта время записи created_at (ISO 8601 UTC, FR-119); у записей
// до этапа 10 — NULL (FR-120). Недостающие колонки добавляются при первом обращении.
//
// Все значения передаются в sql.exec параметрами, SQL без склейки текста (SEC-04, TM-029).
// Сообщение записывается одной синхронной транзакцией: пара, индекс и состояние вместе
// или ничего (FR-60, FM-033). Разговоры этапов 3–5 в хранилище key-value переносятся при первом
// обращении (FR-67, FM-032).

import { estimateTokens } from '../../../../../platform/tokenizer/estimate.js';

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS pairs (
     seq INTEGER PRIMARY KEY,
     text TEXT NOT NULL,
     reply TEXT NOT NULL,
     tokens INTEGER,
     idempotency_key TEXT,
     created_at TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS pairs_idempotency_key ON pairs (idempotency_key)`,
  `CREATE TABLE IF NOT EXISTS facts (
     id INTEGER PRIMARY KEY,
     kind TEXT NOT NULL,
     text TEXT NOT NULL,
     norm TEXT NOT NULL UNIQUE,
     tokens INTEGER NOT NULL,
     first_pair INTEGER NOT NULL,
     last_pair INTEGER NOT NULL,
     outdated INTEGER NOT NULL DEFAULT 0,
     created_at TEXT
   )`,
  `CREATE VIRTUAL TABLE IF NOT EXISTS memory_index USING fts5(
     body, source UNINDEXED, ref UNINDEXED,
     tokenize = 'unicode61 remove_diacritics 2'
   )`,
];

// Сколько записей отдаёт поиск: дальше отбор по бюджету в домене (FR-62, FM-036).
const SEARCH_LIMIT = 20;
// Ключи хранилища key-value этапов 3–5 (ADR-0005).
const LEGACY_META = 'meta';
const LEGACY_WINDOW = 'window';
const LEGACY_PAIR_PREFIX = 'pair:';
// Пара без сохранённого числа токенов (запасной режим, FR-53): оценка сверху для отбора.
const PAIR_ESTIMATE_OVERHEAD = 20;

// Колонки, которых нет в таблицах прежних этапов: [таблица, колонка, определение].
const ADDED_COLUMNS = [
  ['facts', 'outdated', 'INTEGER NOT NULL DEFAULT 0'],
  ['pairs', 'created_at', 'TEXT'],
  ['facts', 'created_at', 'TEXT'],
];

const pairBody = ({ text, reply }) => `${text}\n${reply}`;

export class ConversationTables {
  #storage;
  #ready = false;
  #upgraded = false;

  constructor(storage) {
    this.#storage = storage;
  }

  #exec(query, ...bindings) {
    return this.#storage.sql.exec(query, ...bindings);
  }

  #ensureSchema() {
    if (this.#ready) return;
    this.#storage.transactionSync(() => {
      for (const statement of SCHEMA) this.#exec(statement);
    });
    this.#ready = true;
    this.#upgrade();
  }

  // Таблицы прежних этапов получают недостающие колонки один раз на экземпляр объекта (FR-120).
  // Имена таблиц и колонок — константы модуля, не ввод.
  #upgrade() {
    if (this.#upgraded) return;
    for (const [table, column, definition] of ADDED_COLUMNS) {
      const [row] = this.#exec(
        `SELECT COUNT(*) AS n FROM pragma_table_info(?) WHERE name = ?`,
        table,
        column,
      ).toArray();
      if (row.n === 0) this.#exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
    this.#upgraded = true;
  }

  // После deleteAll таблиц больше нет: схема создаётся заново при следующем обращении.
  forget() {
    this.#ready = false;
    this.#upgraded = false;
  }

  // Таблицы ещё не созданы: разговора нет. Чтение их не создаёт — неизвестный разговор
  // остаётся пустым (TM-011).
  #hasSchema() {
    if (this.#ready) return true;
    const [row] = this.#exec(
      `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'state'`,
    ).toArray();
    this.#ready = Boolean(row);
    if (this.#ready) this.#upgrade();
    return this.#ready;
  }

  #readState() {
    if (!this.#hasSchema()) return null;
    const rows = this.#exec(`SELECT key, value FROM state`).toArray();
    const state = Object.fromEntries(rows.map(({ key, value }) => [key, JSON.parse(value)]));
    return state.meta ? { meta: state.meta, window: state.window ?? [] } : null;
  }

  // Состояние разговора { meta, window } или null. Разговор этапов 3–5 сначала переносится.
  // Возвращает и migratedPairs — число перенесённых пар (для журнала), если перенос был.
  async load() {
    const state = this.#readState();
    const legacyMeta = await this.#storage.get(LEGACY_META);
    if (!legacyMeta) return { state, migratedPairs: undefined };
    if (state) {
      // Перенос уже записан, но старые ключи не удалились (FM-032): удалить сейчас.
      await this.#deleteLegacy();
      return { state, migratedPairs: undefined };
    }
    const migratedPairs = await this.#migrate(legacyMeta);
    return { state: this.#readState(), migratedPairs };
  }

  async #migrate(legacyMeta) {
    const window = (await this.#storage.get(LEGACY_WINDOW)) ?? [];
    const legacyPairs = await this.#storage.list({ prefix: LEGACY_PAIR_PREFIX });
    const pairs = [...legacyPairs].map(([key, pair]) => ({
      seq: Number(key.slice(LEGACY_PAIR_PREFIX.length)),
      ...pair,
    }));
    // firstSequence этапа 3 не нужен: протокол хранит все пары (FR-56).
    const meta = { ...legacyMeta };
    delete meta.firstSequence;
    this.#ensureSchema();
    this.#storage.transactionSync(() => {
      for (const pair of pairs) this.#insertPair(pair);
      this.#writeState(meta, window);
    });
    await this.#deleteLegacy();
    return pairs.length;
  }

  async #deleteLegacy() {
    const legacyPairs = await this.#storage.list({ prefix: LEGACY_PAIR_PREFIX });
    await this.#storage.delete([LEGACY_META, LEGACY_WINDOW, ...legacyPairs.keys()]);
  }

  #writeState(meta, window) {
    let rowsWritten = 0;
    for (const [key, value] of [
      ['meta', meta],
      ['window', window],
    ]) {
      rowsWritten += this.#exec(
        `INSERT INTO state (key, value) VALUES (?, ?)
         ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
        key,
        JSON.stringify(value),
      ).rowsWritten;
    }
    return rowsWritten;
  }

  #insertPair({ seq, text, reply, tokens, key, createdAt }) {
    const pair = this.#exec(
      `INSERT OR IGNORE INTO pairs (seq, text, reply, tokens, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?) RETURNING seq`,
      seq,
      text,
      reply,
      tokens ?? null,
      key ?? null,
      createdAt ?? null,
    );
    const inserted = pair.toArray().length > 0;
    let rowsWritten = pair.rowsWritten;
    if (inserted) {
      rowsWritten += this.#exec(
        `INSERT INTO memory_index (body, source, ref) VALUES (?, 'pair', ?)`,
        pairBody({ text, reply }),
        seq,
      ).rowsWritten;
    }
    return rowsWritten;
  }

  // Новый факт; повтор действующего факта по нормализованному тексту не сохраняется (FR-99), а такой
  // же устаревший факт снова становится действующим. Возвращает true, если факт добавлен или возвращён.
  #insertFact(fact, sequence, createdAt) {
    const [existing] = this.#exec(
      `SELECT id, outdated FROM facts WHERE norm = ?`,
      fact.norm,
    ).toArray();
    if (existing) {
      if (!existing.outdated) return false;
      this.#exec(
        `UPDATE facts SET outdated = 0, last_pair = ? WHERE id = ?`,
        sequence,
        existing.id,
      );
      return true;
    }
    const [row] = this.#exec(
      `INSERT INTO facts (kind, text, norm, tokens, first_pair, last_pair, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      fact.kind,
      fact.text,
      fact.norm,
      fact.tokens,
      sequence,
      sequence,
      createdAt ?? null,
    ).toArray();
    this.#exec(
      `INSERT INTO memory_index (body, source, ref) VALUES (?, 'fact', ?)`,
      fact.text,
      row.id,
    );
    return true;
  }

  // Состояние сейчас, без ожидания: нужно перед записью, потому что за время вызова модели его
  // могли изменить сжатие, другое сообщение или удаление (FR-130, FR-131, FM-083).
  current() {
    return this.#readState();
  }

  // Итог сжатия или отметка о нём: только метаданные и окно (FR-130).
  saveState({ meta, window }) {
    this.#storage.transactionSync(() => this.#writeState(meta, window));
  }

  // Сообщение одной транзакцией (FR-60). message: { meta, window, pair: { seq, text, reply,
  // tokens?, key?, createdAt? } }. → { rowsWritten }.
  saveMessage({ meta, window, pair }) {
    this.#ensureSchema();
    return this.#storage.transactionSync(() => ({
      rowsWritten: this.#insertPair(pair) + this.#writeState(meta, window),
    }));
  }

  // Итог извлечения одной транзакцией (FR-98, FR-99, FM-055): сначала пометки устаревших, затем новые
  // факты с парой-источником sequence и временем createdAt (FR-119). Разговор удалён — ничего не пишется.
  // → { saved, outdated } — сколько фактов добавлено и сколько помечено устаревшими.
  saveFacts({ facts, outdated, sequence, createdAt }) {
    if (!this.#hasSchema()) return { saved: 0, outdated: 0 };
    return this.#storage.transactionSync(() => {
      let marked = 0;
      for (const id of outdated) {
        marked += this.#exec(
          `UPDATE facts SET outdated = 1 WHERE id = ? AND outdated = 0`,
          id,
        ).rowsWritten;
      }
      let saved = 0;
      for (const fact of facts) if (this.#insertFact(fact, sequence, createdAt)) saved += 1;
      return { saved, outdated: marked };
    });
  }

  // Действующие факты от новых к старым (FR-93): [{ id, kind, text, tokens }].
  activeFacts() {
    if (!this.#hasSchema()) return [];
    return this.#exec(
      `SELECT id, kind, text, tokens FROM facts WHERE outdated = 0 ORDER BY id DESC`,
    ).toArray();
  }

  // Пара протокола по номеру или null: вход вызова извлечения (FR-96).
  pairAt(sequence) {
    if (!this.#hasSchema()) return null;
    const [row] = this.#exec(`SELECT text, reply FROM pairs WHERE seq = ?`, sequence).toArray();
    return row ?? null;
  }

  // Сохранённый ответ на запрос с этим Idempotency-Key или null (FR-69).
  findReplyByKey(key) {
    const [row] = this.#exec(
      `SELECT reply FROM pairs WHERE idempotency_key = ? LIMIT 1`,
      key,
    ).toArray();
    return row?.reply ?? null;
  }

  // Самое раннее сохранённое сообщение — название вкладки (docs/specs/chat-tabs.md, FR-269).
  firstText() {
    return this.#exec('SELECT text FROM pairs ORDER BY seq LIMIT 1').toArray()[0]?.text;
  }

  // Последние limit пар от старых к новым и признак, что были более ранние (FR-57). Номер самой
  // ранней пары больше 0 — пары удалены прежним лимитом 100 этапов 3–5 (FR-67, AUD-2026-005).
  history(limit) {
    const rows = this.#exec(
      `SELECT seq, text, reply FROM pairs ORDER BY seq DESC LIMIT ?`,
      limit + 1,
    ).toArray();
    const shown = rows.slice(0, limit).reverse();
    return {
      messages: shown.map(({ text, reply }) => ({ text, reply })),
      truncated: rows.length > limit || (shown[0]?.seq ?? 0) > 0,
    };
  }

  // Поиск FTS5 по фактам и парам с номером меньше beforeSequence (вне окна), по релевантности
  // (FR-108). expression — выражение MATCH из домена, передаётся параметром. Пара — с номером и
  // временем, факт — с номером исходной пары и временем (FR-109).
  search(expression, beforeSequence) {
    const rows = this.#exec(
      `SELECT m.source AS source, p.seq AS seq, p.text AS pair_text, p.reply AS reply,
              p.tokens AS pair_tokens, p.created_at AS pair_created_at,
              f.id AS fact_id, f.text AS fact_text, f.tokens AS fact_tokens,
              f.first_pair AS first_pair, f.created_at AS fact_created_at
       FROM memory_index AS m
       LEFT JOIN pairs AS p ON m.source = 'pair' AND p.seq = m.ref
       LEFT JOIN facts AS f ON m.source = 'fact' AND f.id = m.ref
       WHERE memory_index MATCH ? AND NOT (m.source = 'pair' AND m.ref >= ?)
         AND NOT (m.source = 'fact' AND f.outdated = 1)
       ORDER BY m.rank
       LIMIT ?`,
      expression,
      beforeSequence,
      SEARCH_LIMIT,
    ).toArray();
    return rows.map(toHit).filter(Boolean);
  }
}

function toHit(row) {
  if (row.source === 'fact' && row.fact_text !== null) {
    return {
      source: 'fact',
      id: row.fact_id,
      text: row.fact_text,
      tokens: row.fact_tokens,
      firstPair: row.first_pair,
      createdAt: row.fact_created_at,
    };
  }
  if (row.source === 'pair' && row.pair_text !== null) {
    const tokens =
      row.pair_tokens ??
      estimateTokens(pairBody({ text: row.pair_text, reply: row.reply })) + PAIR_ESTIMATE_OVERHEAD;
    return {
      source: 'pair',
      seq: row.seq,
      text: row.pair_text,
      reply: row.reply,
      tokens,
      createdAt: row.pair_created_at,
    };
  }
  return null;
}
