// Приёмочные тесты API: поиск по уточнению (US-71, AC-301…AC-307).
// Спецификация: docs/specs/follow-up-search.md, ADR-0020. Критерии утверждены инженером.
// Изменять только по явному запросу инженера (DEV-03). Ответы настоящей модели (NFR-83) —
// scripts/eval-found-chunks.js. AC-303 и AC-304 — в document-recall.test.js.

import { reset } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADMIN, ANN, signIn } from '../support/session.js';
import { isExtractCall, modelAnswer } from './support/api.js';
import { SHIPS, createTables, failing } from './support/documents.js';
import {
  RERANKER_ID,
  callsOf,
  chatBindings,
  documentsBlock,
  searchAi,
  searchableVectors,
  uploadReady,
} from './support/document-answers.js';
import { logEvents, replyInputs } from './support/memory.js';
import { sendFully } from './support/statistics.js';

const FIRST = 'Which frigate carries medical patients?';
const NEBULON = 'The EF76 Nebulon-B escort frigate carries 700 to 745 medical patients.';
const FOLLOW_UP = 'What class is its backup hyperdrive?';

let ann;
let vectors;

beforeEach(async () => {
  await createTables();
  vectors = searchableVectors();
  await uploadReady(await signIn(ADMIN), vectors, { 'ships.md': SHIPS });
  ann = await signIn(ANN);
});
afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

// Первый вопрос с ответом reply, затем уточнение text со своей заглушкой моделей.
async function followUp({ reply = NEBULON, text = FOLLOW_UP, relevant = [], extra = {} }) {
  const bindings = chatBindings(vectors);
  const before = searchAi({ relevant: ['1,600 meters'], replies: [modelAnswer(reply)] });
  const { conversationId } = await sendFully(ann, { text: FIRST }, before, bindings);
  const ai = searchAi({ relevant });
  const body = { text, conversationId };
  const { status } = await sendFully(ann, body, ai, { ...bindings, ...extra });
  const input = replyInputs(ai.chat).find((call) => !isExtractCall(call));
  return { status, input, before, query: callsOf(ai, RERANKER_ID)[0]?.[1].query };
}

describe('US-71. Уточнение о корабле, который назвал чат', () => {
  it('AC-301 уточнение ищется вместе с прошлым вопросом и ответом чата', async () => {
    const { query, input } = await followUp({});

    expect(query).toBe(`${FIRST} ${NEBULON} ${FOLLOW_UP}`);
    expect(input.messages.at(-1)).toEqual({ role: 'user', content: FOLLOW_UP });
  });

  it('AC-302 вопрос со своим именем ищется без добавок', async () => {
    const text = 'What is the crew of the CR90?';

    expect((await followUp({ text })).query).toBe(text);
  });

  it('AC-305 от длинного ответа чата в поиск идёт не больше 300 знаков', async () => {
    const { query } = await followUp({ reply: `${NEBULON} ${'It is long. '.repeat(60)}` });

    const reply = query.slice(FIRST.length + 1, -FOLLOW_UP.length - 1);
    expect(reply.startsWith(NEBULON)).toBe(true);
    expect(reply.length).toBeLessThanOrEqual(300);
  });

  it('AC-306 чанки прошлого ответа в следующий контекст не попадают', async () => {
    const { before, input } = await followUp({ relevant: [] });

    expect(documentsBlock(replyInputs(before.chat)[0]).content).toContain('1,600 meters');
    expect(documentsBlock(input)).toBeUndefined();
    expect(JSON.stringify(input.messages)).not.toContain('1,600 meters');
  });

  it('AC-307 поиск по уточнению не отвечает: чат отвечает без документов', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    const extra = { DOCUMENTS: { prepare: failing('D1 is down') } };
    const { status, input } = await followUp({ extra });

    expect(status).toBe(200);
    expect(documentsBlock(input)).toBeUndefined();
    const searches = logEvents(log).filter(({ event }) => event === 'document.search');
    expect(searches.at(-1)).toMatchObject({ level: 'warn', outcome: 'failed' });
    expect(JSON.stringify(logEvents(log))).not.toContain('Nebulon');
  });
});
