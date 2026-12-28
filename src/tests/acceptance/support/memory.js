// Помощники приёмочных тестов этапа 6 (не тесты). Изменять только по явному запросу инженера (DEV-03).
//
// Долговременная память живёт в таблицах SQLite Durable Object разговора (ADR-0008):
// pairs — протокол, facts — факты, memory_index — индекс FTS5, state — метаданные и окно.
// Тесты читают таблицы напрямую только там, где критерий говорит о хранилище.

import { env } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import { ownConversation } from '../../support/session.js';
import { saveSettings } from './admin.js';
import { inputsOf, isSummaryCall } from './api.js';
import { emojiTokens } from './tokens.js';

// Этап 9 (docs/specs/pinned-facts.md, FR-90, FR-91; изменено с разрешения инженера 2026-12-21):
// блоки контекста — сообщения user в тегах, за каждым — ответ assistant «Noted.».
// Результат search_history (этап 10, FR-109; было «Из памяти» <recalled> этапов 6–9).
export const SEARCH_TAG = '<search_results>';
export const PINNED_TAG = '<pinned_facts>';
export const SUMMARY_TAG = '<conversation_summary>';
export const ACK = 'Noted.';

export const conversationStub = (id) => env.CONVERSATIONS.get(env.CONVERSATIONS.idFromString(id));

export const sql = (id, query, ...bindings) =>
  runInDurableObject(conversationStub(id), (_, state) =>
    state.storage.sql.exec(query, ...bindings).toArray(),
  );

export const pairCount = async (id) => (await sql(id, 'SELECT COUNT(*) AS n FROM pairs'))[0].n;

export const facts = (id) =>
  sql(id, 'SELECT kind, text, first_pair, last_pair FROM facts ORDER BY id');

// Действующие факты (не помеченные устаревшими, FR-98), этап 9.
export const activeFacts = (id) =>
  sql(id, 'SELECT id, kind, text FROM facts WHERE outdated = 0 ORDER BY id');

// Таблицы разговора, кроме служебных таблиц Cloudflare и SQLite.
export const userTables = (id) =>
  sql(
    id,
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%'",
  );

export const replyInputs = (ai) => inputsOf(ai).filter((input) => !isSummaryCall(input));

const blockWith = (tag) => (input) =>
  input.messages.find(({ role, content }) => role === 'user' && content.startsWith(tag));

// Блоки промпта ответа или undefined: закреплённые факты, сводка.
// Результаты поиска вызова — все сообщения tool с тегом <search_results> по порядку (ADR-0018).
export const searchResults = (input) =>
  input.messages.filter(({ role, content }) => role === 'tool' && content.startsWith(SEARCH_TAG));
export const pinnedBlock = blockWith(PINNED_TAG);
export const summaryBlock = blockWith(SUMMARY_TAG);

// Маленькое окно: пара с ответом из 200 токенов — около 215 токенов. Две пары помещаются
// в окно 500, перед третьим вопросом после них фолд оставляет одну пару (не больше 300).
// Фолды: перед 4-м сообщением (пары 0–1), перед 6-м (2–3), перед 8-м (4–5).
export const SMALL_WINDOW = { windowMaxTokens: 500, windowAfterFoldTokens: 300 };
export const PAIR_REPLY = emojiTokens(200);

export async function useSmallWindow(extra = {}) {
  const response = await saveSettings({ values: { ...SMALL_WINDOW, ...extra } });
  if (response.status !== 200) throw new Error(`settings: ${response.status}`);
}

export const logEvents = (spy) =>
  spy.mock.calls
    .map(([line]) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);

export const completedEvent = (spy) =>
  logEvents(spy).findLast(({ event }) => event === 'request.completed');

// Разговор этапа 5 в прежнем хранилище key-value: meta, window, pair:NNN (ADR-0005, ADR-0007).
export async function seedStage5Conversation(pairs, { windowSize = 2, summary = '' } = {}) {
  const id = env.CONVERSATIONS.newUniqueId();
  const stored = pairs.map(({ text, reply }) => ({ text, reply, key: null }));
  await runInDurableObject(env.CONVERSATIONS.get(id), (_, state) =>
    state.storage.put({
      meta: {
        lastMessageAt: Date.now(),
        summary,
        nextSequence: pairs.length,
        firstSequence: 0,
      },
      window: pairs.slice(-windowSize).map(({ text, reply }) => ({ text, reply })),
      ...Object.fromEntries(
        stored.map((pair, sequence) => [`pair:${String(sequence).padStart(12, '0')}`, pair]),
      ),
    }),
  );
  await ownConversation(id.toString());
  return id.toString();
}
