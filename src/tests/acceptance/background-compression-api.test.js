// Приёмочные тесты API: сжатие памяти в фоне и поиск только по делу (US-32, US-33).
// Спецификация: docs/specs/background-compression.md, ADR-0013. Критерии утверждены инженером
// 2026-12-25. Изменять только по явному запросу инженера (DEV-03).
//
// Окно маленькое (support/memory.js): сжатие нужно на четвёртом сообщении, сворачиваются пары 0–1.

import { reset, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DAY_MS,
  chat,
  chatWithFacts,
  compressionSettled,
  expectProblem,
  history,
  inputsOf,
  isSummaryCall,
  modelAnswer,
  modelFacts,
  modelSearch,
  modelSummary,
  numbered,
  remove,
  request,
  scriptedAi,
  useModel,
  userTexts,
} from './support/api.js';
import { saveSettings } from './support/admin.js';
import {
  PAIR_REPLY,
  completedEvent,
  conversationStub,
  logEvents,
  pairCount,
  replyInputs,
  searchResults,
  sql,
  summaryBlock,
  useSmallWindow,
} from './support/memory.js';
import { emojiTokens } from './support/tokens.js';

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await reset();
});

const SUMMARY = 'The visitor asked numbered questions.';
const FAILED = new Error('3040: capacity exceeded');
const captureLog = () => vi.spyOn(console, 'log').mockImplementation(() => {});
const eventsNamed = (log, name) => logEvents(log).filter(({ event }) => event === name);
const alarmOf = (id) =>
  runInDurableObject(conversationStub(id), (_, state) => state.storage.getAlarm());
const stateOf = async (id) =>
  Object.fromEntries(
    (await sql(id, 'SELECT key, value FROM state')).map(({ key, value }) => [
      key,
      JSON.parse(value),
    ]),
  );
const windowTexts = async (id) => (await stateOf(id)).window.map(({ text }) => text);
const hasTool = (input) => input.messages[0].content.includes('search_history');

// Три сообщения до сжатия: следующее его запустит.
async function beforeCompression() {
  await useSmallWindow();
  return chat(scriptedAi({ replies: [modelAnswer(PAIR_REPLY)] }), numbered(1, 3));
}

// Модель, у которой вызов сводки ждёт, пока тест не разрешит его.
function heldSummary() {
  let release;
  const held = new Promise((resolve) => {
    release = () => resolve(modelSummary(SUMMARY));
  });
  const ai = scriptedAi({ replies: [modelAnswer(PAIR_REPLY)], summaries: [() => held] });
  const started = () =>
    vi.waitFor(() => expect(inputsOf(ai).filter(isSummaryCall)).toHaveLength(1), { interval: 5 });
  return { ai, release, started };
}

async function sendDuringCompression(id, ai, text) {
  await useModel(id, ai);
  const response = await request(ai, { text, conversationId: id });
  expect(response.status).toBe(200);
}

describe('US-32. Длинный разговор не останавливается', () => {
  it('AC-144 ответ не ждёт сжатия, итог сжатия — в следующем промпте', async () => {
    const id = await beforeCompression();
    const { ai, release, started } = heldSummary();

    // Ответ приходит, хотя вызов сводки ещё не закончился.
    await sendDuringCompression(id, ai, 'question 04');
    expect(isSummaryCall(inputsOf(ai)[0])).toBe(false);
    await started();
    release();
    await compressionSettled(id);

    ai.run.mockClear();
    await chat(ai, ['question 05'], id);
    const [next] = replyInputs(ai);
    expect(summaryBlock(next).content).toContain(SUMMARY);
    expect(userTexts(next)).toEqual(numbered(3, 5));
  });

  it('AC-145 сбой сжатия: три сообщения подряд получают ответ, пары на месте', async () => {
    const id = await beforeCompression();
    const log = captureLog();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = scriptedAi({ replies: [modelAnswer(PAIR_REPLY)], summaries: [FAILED] });

    await chat(failing, numbered(4, 6), id);

    expect(eventsNamed(log, 'memory.compress_failed')).toHaveLength(3);
    expect(eventsNamed(log, 'memory.compress_failed')[0]).toMatchObject({ reason: 'error' });
    expect((await stateOf(id)).meta.summary).toBe('');
    expect(await windowTexts(id)).toEqual(numbered(1, 6));
    expect((await (await history(id)).json()).messages).toHaveLength(6);
  });

  it('AC-146 промпт больше бюджета: входят новые пары, остальные находит поиск', async () => {
    // Первая пара короткая, следующие — около 2 600 токенов: четыре пары и системный промпт
    // больше бюджета 8 000, входят две последние.
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const failing = scriptedAi({
      replies: [modelAnswer('Nice name!'), modelAnswer(emojiTokens(2600))],
      summaries: [FAILED],
    });
    const id = await chat(failing, ['My project is Bluebird', ...numbered(2, 4)]);
    const ai = scriptedAi({
      replies: [modelSearch('Bluebird'), modelAnswer('Bluebird.')],
      summaries: [FAILED],
    });
    const log = captureLog();

    await chat(ai, ['What is my project?'], id);

    const [first, second] = replyInputs(ai);
    expect(userTexts(first)).toEqual([...numbered(3, 4), 'What is my project?']);
    expect(searchResults(second)[0].content).toContain('My project is Bluebird');
    const completed = completedEvent(log);
    expect(completed.trimmedPairs).toBe(2);
    expect(completed.promptTokens).toBeLessThanOrEqual(8000);
    expect(await pairCount(id)).toBe(5);
  });

  it('AC-147 сообщение во время сжатия: новая пара остаётся, свёрнутые уходят', async () => {
    const id = await beforeCompression();
    const { ai, release, started } = heldSummary();
    await sendDuringCompression(id, ai, 'question 04');
    await started();

    await sendDuringCompression(id, ai, 'question 05');
    release();
    await compressionSettled(id);

    expect(await windowTexts(id)).toEqual(numbered(3, 5));
    expect((await stateOf(id)).meta.summary).toBe(SUMMARY);
    expect((await (await history(id)).json()).messages).toHaveLength(5);
    expect(inputsOf(ai).filter(isSummaryCall)).toHaveLength(1);
  });

  it('AC-147 сжатие закончилось, пока модель отвечала: свёрнутые пары не возвращаются', async () => {
    const id = await beforeCompression();
    const { ai, release, started } = heldSummary();
    await sendDuringCompression(id, ai, 'question 04');
    await started();
    const slow = scriptedAi({
      replies: [
        async () => {
          release();
          await compressionSettled(id);
          return modelAnswer(PAIR_REPLY);
        },
      ],
    });

    const response = await request(slow, { text: 'question 05', conversationId: id });

    expect(response.status).toBe(200);
    await compressionSettled(id);
    expect((await stateOf(id)).meta.summary).toBe(SUMMARY);
    expect(await windowTexts(id)).toEqual(numbered(3, 5));
    // Шаг выбран по прежнему, длинному окну: второе сжатие сразу после первого не нужно.
    expect(inputsOf(ai).filter(isSummaryCall)).toHaveLength(1);
  });

  it('AC-148 удаление во время сжатия: разговор не появляется снова', async () => {
    const id = await beforeCompression();
    const { ai, release, started } = heldSummary();
    await sendDuringCompression(id, ai, 'question 04');
    await started();

    expect((await remove(id)).status).toBe(204);
    release();
    await compressionSettled(id);

    await expectProblem(await history(id), 404, 'CONVERSATION_NOT_FOUND');
    const tables = await sql(id, "SELECT name FROM sqlite_master WHERE name = 'pairs'");
    expect(tables).toEqual([]);
  });

  it.each([
    ['успешного', modelSummary(SUMMARY)],
    ['неудачного', FAILED],
  ])('AC-149 после %s сжатия разговор хранится 7 дней и удаляется', async (_, summary) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const id = await beforeCompression();
    const sentAt = Date.now();
    await chat(
      scriptedAi({ replies: [modelAnswer(PAIR_REPLY)], summaries: [summary] }),
      ['question 04'],
      id,
    );

    const alarmAt = await alarmOf(id);
    expect(alarmAt).toBeGreaterThanOrEqual(sentAt + 7 * DAY_MS);
    expect(alarmAt).toBeLessThanOrEqual(Date.now() + 7 * DAY_MS);

    // Повторный запуск раньше срока (платформа может повторить будильник) разговор не удаляет.
    expect(await runDurableObjectAlarm(conversationStub(id))).toBe(true);
    expect((await history(id)).status).toBe(200);
    expect(await alarmOf(id)).toBe(alarmAt);

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(alarmAt + 1);
    expect(await runDurableObjectAlarm(conversationStub(id))).toBe(true);
    expect(await sql(id, "SELECT name FROM sqlite_master WHERE name = 'pairs'")).toEqual([]);
  });

  it('AC-150 журнал сжатия: числа без текстов', async () => {
    const id = await beforeCompression();
    const log = captureLog();
    const ai = scriptedAi({
      replies: [modelAnswer(PAIR_REPLY)],
      summaries: [modelSummary(SUMMARY)],
    });

    await chat(ai, ['question 04'], id);

    const [event] = eventsNamed(log, 'memory.compressed');
    expect(event).toMatchObject({ memoryStep: 'fold', pairs: 2 });
    for (const field of ['summaryTokens', 'windowTokens']) expect(event[field]).toBeGreaterThan(0);
    expect(event.durationMs).toBeGreaterThanOrEqual(0);
    const text = JSON.stringify(logEvents(log));
    for (const secret of ['question 0', SUMMARY, id]) expect(text).not.toContain(secret);
  });
});

describe('US-33. Поиск только по делу', () => {
  it('AC-151 искать нечего: инструмента нет, вызов ответа один', async () => {
    const ai = scriptedAi({
      extractions: [
        modelFacts([{ kind: 'detail', text: 'The project is Bluebird.' }]),
        modelFacts([]),
      ],
    });
    const id = await chatWithFacts(ai, ['My project is Bluebird', 'Thanks']);
    ai.run.mockClear();

    await chat(ai, ['What is my project?'], id);

    expect(inputsOf(ai)).toHaveLength(1);
    expect(hasTool(inputsOf(ai)[0])).toBe(false);
  });

  it('AC-152 пары ушли в сводку: модель получает поиск и находит деталь', async () => {
    await useSmallWindow();
    const setup = scriptedAi({ replies: [modelAnswer(PAIR_REPLY)] });
    const id = await chat(setup, ['My project is Bluebird', ...numbered(2, 4)]);
    const ai = scriptedAi({ replies: [modelSearch('Bluebird'), modelAnswer('Bluebird.')] });

    await chat(ai, ['What is my project?'], id);

    expect(hasTool(replyInputs(ai)[0])).toBe(true);
    expect(searchResults(replyInputs(ai)[1])[0].content).toContain('My project is Bluebird');
  });

  it('AC-152 факт не поместился в блок: модель получает поиск', async () => {
    expect((await saveSettings({ values: { pinnedFactsTokens: 0 } })).status).toBe(200);
    const ai = scriptedAi({
      extractions: [
        modelFacts([{ kind: 'detail', text: 'The project is Bluebird.' }]),
        modelFacts([]),
      ],
    });
    const id = await chatWithFacts(ai, ['My project is Bluebird']);
    ai.run.mockClear();

    await chat(ai, ['Hello again'], id);

    expect(hasTool(inputsOf(ai)[0])).toBe(true);
  });
});
