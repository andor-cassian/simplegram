// Таблицы долговременной памяти на настоящем SQLite Durable Object (ADR-0008): перенос этапа 5,
// одна транзакция на сообщение, строки на сообщение (NFR-22), поиск вне окна, большой разговор.
// Время процессора в workerd во время вычислений не идёт, поэтому NFR-21 проверяется по CPU time
// в Workers Observability; здесь — что поиск по 600 парам и 1 000 фактам отдаёт не больше 20 записей.

import { env } from 'cloudflare:workers';
import { reset, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it } from 'vitest';
import { matchExpression, searchTerms } from '../domain/memory-recall.js';
import { normalizeFact } from '../domain/memory-facts.js';
import { ConversationTables } from './conversation-tables.js';

afterEach(async () => {
  await reset();
});

const inObject = (callback) =>
  runInDurableObject(env.CONVERSATIONS.get(env.CONVERSATIONS.newUniqueId()), (_, state) =>
    callback(new ConversationTables(state.storage), state.storage),
  );

const meta = (nextSequence) => ({
  lastMessageAt: Date.now(),
  summary: '',
  summaryTokens: 0,
  nextSequence,
});
const fact = (text, kind = 'detail') => ({ kind, text, norm: normalizeFact(text), tokens: 10 });
const search = (tables, question, beforeSequence) =>
  tables.search(matchExpression(searchTerms(question)), beforeSequence);

function saveNumbered(tables, count, { text = (seq) => `question ${seq}`, facts = () => [] } = {}) {
  for (let seq = 0; seq < count; seq += 1) {
    tables.saveMessage({
      meta: meta(seq + 1),
      window: [],
      pair: { seq, text: text(seq), reply: `answer ${seq}`, tokens: 30 },
    });
    const found = facts(seq);
    if (found.length > 0) tables.saveFacts({ facts: found, outdated: [], sequence: seq });
  }
}

describe('ConversationTables', () => {
  it('reads nothing and creates no tables for an unknown conversation (TM-011)', async () => {
    const tables = await inObject(async (tables, storage) => {
      expect(await tables.load()).toEqual({ state: null, migratedPairs: undefined });
      return storage.sql
        .exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pairs'")
        .toArray();
    });
    expect(tables).toEqual([]);
  });

  it('saves a pair with state, then facts of the pair, and finds them', async () => {
    await inObject(async (tables) => {
      tables.saveMessage({
        meta: meta(1),
        window: [{ text: 'Мой проект называется Борей', reply: 'ok', tokens: 20 }],
        pair: { seq: 0, text: 'Мой проект называется Борей', reply: 'ok', tokens: 20, key: 'k' },
      });
      const { saved } = tables.saveFacts({
        facts: [fact('Проект называется Борей.'), fact('проект называется борей')],
        outdated: [],
        sequence: 0,
      });

      expect(saved).toBe(1);
      expect(tables.pairAt(0)).toEqual({ text: 'Мой проект называется Борей', reply: 'ok' });
      expect((await tables.load()).state.meta.nextSequence).toBe(1);
      expect(tables.findReplyByKey('k')).toBe('ok');
      const hits = search(tables, 'Как называется проект?', 1);
      expect(hits.map(({ source }) => source).sort()).toEqual(['fact', 'pair']);
    });
  });

  it('writes not more than 100 SQLite rows for a message (NFR-22)', async () => {
    await inObject(async (tables) => {
      saveNumbered(tables, 50);
      const { rowsWritten } = tables.saveMessage({
        meta: meta(51),
        window: [],
        pair: { seq: 50, text: 'x '.repeat(500), reply: 'y '.repeat(1000), tokens: 900 },
      });
      expect(rowsWritten).toBeGreaterThan(0);
      expect(rowsWritten).toBeLessThanOrEqual(100);
    });
  });

  it('marks outdated facts, keeps them stored and leaves them out of the block and search (FR-98)', async () => {
    await inObject(async (tables, storage) => {
      saveNumbered(tables, 2, {
        facts: (seq) => [fact(seq === 0 ? 'Lives in Oslo.' : 'Prefers short answers.')],
      });
      const [newest, oldest] = tables.activeFacts();
      expect([newest.text, oldest.text]).toEqual(['Prefers short answers.', 'Lives in Oslo.']);

      const result = tables.saveFacts({
        facts: [fact('Lives in Bergen.')],
        outdated: [oldest.id, 999],
        sequence: 1,
      });

      expect(result).toEqual({ saved: 1, outdated: 1 });
      expect(tables.activeFacts().map(({ text }) => text)).toEqual([
        'Lives in Bergen.',
        'Prefers short answers.',
      ]);
      const stored = storage.sql.exec('SELECT text, outdated FROM facts ORDER BY id').toArray();
      expect(stored).toContainEqual({ text: 'Lives in Oslo.', outdated: 1 });
      const found = search(tables, 'Oslo', 2).map(({ text }) => text);
      expect(found).not.toContain('Lives in Oslo.');
    });
  });

  it('brings an outdated fact back when it is extracted again', async () => {
    await inObject(async (tables) => {
      saveNumbered(tables, 1, { facts: () => [fact('Lives in Oslo.')] });
      const [{ id }] = tables.activeFacts();
      tables.saveFacts({ facts: [], outdated: [id], sequence: 0 });
      expect(tables.activeFacts()).toEqual([]);

      expect(
        tables.saveFacts({ facts: [fact('lives in oslo')], outdated: [], sequence: 0 }),
      ).toEqual({ saved: 1, outdated: 0 });
      expect(tables.activeFacts().map((row) => row.id)).toEqual([id]);
    });
  });

  it('two extractions of the same pair save a fact once and mark it outdated once (FM-055)', async () => {
    await inObject(async (tables) => {
      saveNumbered(tables, 2, { facts: (seq) => (seq === 0 ? [fact('Lives in Oslo.')] : []) });
      const [{ id }] = tables.activeFacts();
      const extraction = { facts: [fact('Lives in Bergen.')], outdated: [id], sequence: 1 };

      const first = tables.saveFacts(extraction);
      const second = tables.saveFacts({ ...extraction, facts: [fact('lives in bergen')] });

      expect(first).toEqual({ saved: 1, outdated: 1 });
      expect(second).toEqual({ saved: 0, outdated: 0 });
      expect(tables.activeFacts().map(({ text }) => text)).toEqual(['Lives in Bergen.']);
    });
  });

  it('adds the outdated column to a facts table of stages 6–8', async () => {
    await inObject(async (tables, storage) => {
      saveNumbered(tables, 1, { facts: () => [fact('Lives in Oslo.')] });
      storage.sql.exec('ALTER TABLE facts DROP COLUMN outdated');

      const reopened = new ConversationTables(storage);

      expect(reopened.activeFacts().map(({ text }) => text)).toEqual(['Lives in Oslo.']);
    });
  });

  it('keeps the time of pairs and facts and the source pair of a fact (FR-119, AC-131)', async () => {
    await inObject(async (tables) => {
      tables.saveMessage({
        meta: meta(1),
        window: [],
        pair: {
          seq: 0,
          text: 'My project is Bluebird',
          reply: 'ok',
          tokens: 20,
          createdAt: '2026-12-20T10:15:42.000Z',
        },
      });
      tables.saveFacts({
        facts: [fact('The project is Bluebird.')],
        outdated: [],
        sequence: 0,
        createdAt: '2026-12-20T10:16:00.000Z',
      });

      const hits = search(tables, 'project Bluebird', 1);

      expect(hits.find(({ source }) => source === 'pair')).toMatchObject({
        seq: 0,
        createdAt: '2026-12-20T10:15:42.000Z',
      });
      expect(hits.find(({ source }) => source === 'fact')).toMatchObject({
        firstPair: 0,
        createdAt: '2026-12-20T10:16:00.000Z',
      });
    });
  });

  it('adds the time columns to pairs and facts of stage 9, old records stay without time (FR-120, AC-132)', async () => {
    await inObject(async (tables, storage) => {
      saveNumbered(tables, 1, { text: () => 'Bluebird project', facts: () => [fact('Bluebird.')] });
      storage.sql.exec('ALTER TABLE pairs DROP COLUMN created_at');
      storage.sql.exec('ALTER TABLE facts DROP COLUMN created_at');

      const reopened = new ConversationTables(storage);
      reopened.saveMessage({
        meta: meta(2),
        window: [],
        pair: {
          seq: 1,
          text: 'new',
          reply: 'ok',
          tokens: 5,
          createdAt: '2026-12-21T09:00:00.000Z',
        },
      });

      const hits = search(reopened, 'Bluebird', 2);
      expect(hits.map(({ createdAt }) => createdAt)).toEqual([null, null]);
      const [row] = storage.sql.exec('SELECT created_at FROM pairs WHERE seq = 1').toArray();
      expect(row.created_at).toBe('2026-12-21T09:00:00.000Z');
    });
  });

  it('saves no facts for a deleted conversation', async () => {
    await inObject(async (tables) => {
      expect(tables.saveFacts({ facts: [fact('x y z')], outdated: [], sequence: 0 })).toEqual({
        saved: 0,
        outdated: 0,
      });
      expect(tables.activeFacts()).toEqual([]);
    });
  });

  it('does not find pairs that are still in the window', async () => {
    await inObject(async (tables) => {
      saveNumbered(tables, 5, { text: (seq) => `Борей ${seq}` });
      const found = search(tables, 'Борей', 3).map(({ text }) => text);
      expect(found.sort()).toEqual(['Борей 0', 'Борей 1', 'Борей 2']);
    });
  });

  it('treats FTS5 and SQL syntax in a question as plain words (TM-029)', async () => {
    await inObject(async (tables) => {
      saveNumbered(tables, 2, { text: () => `"); DROP TABLE pairs; -- NEAR(a b) title:x` });
      expect(() => search(tables, `"); DROP TABLE pairs; -- NEAR(a b) title:x`, 2)).not.toThrow();
      expect(tables.history(10).messages).toHaveLength(2);
    });
  });

  it('returns at most 20 hits from 600 pairs and 1 000 facts (FM-036, NFR-21)', async () => {
    await inObject(async (tables) => {
      saveNumbered(tables, 600, {
        text: (seq) => `Борей question ${seq}`,
        facts: (seq) => [0, 1].map((index) => fact(`Факт ${seq}-${index} про Борей.`)),
      });
      expect(tables.history(100).truncated).toBe(true);
      expect(search(tables, 'Расскажи про Борей', 598)).toHaveLength(20);
    });
  });

  it('migrates a stage 5 conversation once and removes the old keys (FR-67, FM-032)', async () => {
    await inObject(async (tables, storage) => {
      await storage.put({
        meta: { lastMessageAt: Date.now(), summary: 'S', nextSequence: 3, firstSequence: 1 },
        window: [{ text: 'q2', reply: 'a2' }],
        'pair:000000000001': { text: 'q1', reply: 'a1', key: null },
        'pair:000000000002': { text: 'q2', reply: 'a2', key: 'k2' },
      });

      const first = await tables.load();
      expect(first.migratedPairs).toBe(2);
      expect(first.state.meta).toEqual({
        lastMessageAt: expect.any(Number),
        summary: 'S',
        nextSequence: 3,
      });
      expect(await storage.list()).toEqual(new Map());
      expect(tables.findReplyByKey('k2')).toBe('a2');

      // Ключи остались после переноса (сбой удаления): повтор не создаёт дублей.
      await storage.put('meta', { lastMessageAt: Date.now(), summary: 'old', nextSequence: 3 });
      await storage.put('pair:000000000001', { text: 'q1', reply: 'a1', key: null });
      const second = await tables.load();
      expect(second.migratedPairs).toBeUndefined();
      expect(second.state.meta.summary).toBe('S');
      expect(tables.history(10).messages).toEqual([
        { text: 'q1', reply: 'a1' },
        { text: 'q2', reply: 'a2' },
      ]);
      expect(await storage.list()).toEqual(new Map());
      // Пара 0 была удалена прежним лимитом 100: история отмечает, что были более ранние.
      expect(tables.history(10).truncated).toBe(true);
    });
  });
});
