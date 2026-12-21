// Приёмочные тесты API этапа 6: полный протокол, журнал и настройка подгрузки (US-16, US-17).
// Спецификация: docs/specs/long-term-memory.md, ADR-0008. Изменять только по явному запросу
// инженера (DEV-03). Тесты добавлены с разрешения инженера 2026-12-15.
// Этап 9 (изменено с разрешения инженера 2026-12-21): факт сохраняет вызов извлечения после ответа
// (FR-96), а не фолд; блок фактов выключен, чтобы факт находился поиском, как на этапе 6 (FR-95).
// Лимит времени AC-64 поднят до 20 с с разрешения инженера 2026-12-17: с этапа 7 каждое из 120
// сообщений ещё записывает образец точности подсчёта, и на раннере CI тест не укладывался в 5 с.

import { reset } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { conversationMessagesSchema } from '../../contracts/generated/simplegram.js';
import {
  DAY_MS,
  modelAnswer,
  modelFacts,
  scriptedAi,
  request,
  chat,
  chatWithFacts,
  numbered,
  history,
  remove,
  expectProblem,
} from './support/api.js';
import { adminState, saveSettings } from './support/admin.js';
import {
  PAIR_REPLY,
  completedEvent,
  facts,
  logEvents,
  pairCount,
  recallBlock,
  replyInputs,
  seedStage5Conversation,
  sql,
  useSmallWindow,
  userTables,
} from './support/memory.js';

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await reset();
});

const PROJECT = 'Мой проект называется Борей';
const FACT = { kind: 'detail', text: 'Проект называется Борей.' };
const smallPairs = (first, ...rest) => [first, ...rest.map((n) => `question 0${n}`)];

// Разговор с фактом: извлечение после первого ответа сохраняет FACT, фолд перед четвёртым
// сообщением уводит первую пару из окна (support/memory.js).
async function conversationWithFact() {
  await useSmallWindow({ pinnedFactsTokens: 0 });
  const ai = scriptedAi({
    replies: [modelAnswer(PAIR_REPLY)],
    extractions: [modelFacts([FACT]), modelFacts([])],
  });
  const id = await chatWithFacts(ai, smallPairs(PROJECT, 2, 3, 4));
  expect(await facts(id)).toHaveLength(1);
  return id;
}

describe('US-16. Весь разговор хранится и удаляется целиком', () => {
  it('AC-64 хранятся все 120 пар, история показывает последние 100', async () => {
    const id = await chat(scriptedAi(), numbered(1, 120));

    const body = conversationMessagesSchema.parse(await (await history(id)).json());

    expect(body.truncated).toBe(true);
    expect(body.messages).toHaveLength(100);
    expect(body.messages[0].text).toBe('question 21');
    expect(await pairCount(id)).toBe(120);
  }, 20_000);

  it('AC-65 пара сохраняется с числом токенов и находится поиском после ухода из окна', async () => {
    await useSmallWindow();
    const ai = scriptedAi({ replies: [modelAnswer(PAIR_REPLY)] });
    const id = await chat(ai, ['My project is called Boreas']);
    const [first] = await sql(id, 'SELECT text, tokens FROM pairs WHERE seq = 0');
    expect(first.text).toBe('My project is called Boreas');
    expect(first.tokens).toBeGreaterThan(200);

    await chat(ai, ['question 02', 'question 03', 'question 04'], id);
    ai.run.mockClear();
    await chat(ai, ['What is my project called?'], id);

    expect(recallBlock(replyInputs(ai)[0])?.content).toContain('My project is called Boreas');
  });

  it('AC-76 разговор этапа 5: пары переносятся в протокол без лишних вызовов модели', async () => {
    const pairs = [
      { text: PROJECT, reply: 'Красивое название.' },
      ...numbered(2, 40).map((text) => ({ text, reply: 'ok' })),
    ];
    const id = await seedStage5Conversation(pairs);
    const ai = scriptedAi();

    const response = await request(ai, { text: 'Как называется мой проект?', conversationId: id });

    expect(response.status).toBe(200);
    expect(ai.run).toHaveBeenCalledTimes(1);
    expect(await pairCount(id)).toBe(41);
    expect(recallBlock(replyInputs(ai)[0])?.content).toContain(PROJECT);
    const body = conversationMessagesSchema.parse(await (await history(id)).json());
    expect(body.messages).toHaveLength(41);
    expect(body.messages[0].text).toBe(PROJECT);
  });

  it('AC-77 New chat удаляет пары, факты и индекс', async () => {
    const id = await conversationWithFact();
    await chat(scriptedAi(), numbered(5, 120), id);
    expect(await pairCount(id)).toBe(120);

    expect((await remove(id)).status).toBe(204);

    expect(await userTables(id)).toEqual([]);
    await expectProblem(await history(id), 404, 'CONVERSATION_NOT_FOUND');
  });

  it('AC-78 срок хранения истёк, а будильник не сработал: 404 и память удалена', async () => {
    const id = await conversationWithFact();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 8 * DAY_MS);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const ai = scriptedAi();

    await expectProblem(
      await request(ai, { text: 'Как называется мой проект?', conversationId: id }),
      404,
      'CONVERSATION_NOT_FOUND',
    );

    expect(ai.run).not.toHaveBeenCalled();
    expect(logEvents(log).some(({ event }) => event === 'conversation.expired')).toBe(true);
    expect(await userTables(id)).toEqual([]);
  });

  it('AC-79 повтор с тем же Idempotency-Key находит ответ за пределами последних 100 пар', async () => {
    const key = crypto.randomUUID();
    const id = await chat(scriptedAi(), ['question 001']);
    const first = await request(
      scriptedAi({ replies: [modelAnswer('Answer for K')] }),
      { text: 'question 002', conversationId: id },
      { headers: { 'Idempotency-Key': key } },
    );
    expect(first.status).toBe(200);
    await chat(scriptedAi(), numbered(3, 150), id);
    expect(await pairCount(id)).toBe(150);

    const ai = scriptedAi({ replies: [modelAnswer('Another answer')] });
    const repeated = await request(
      ai,
      { text: 'question 002', conversationId: id },
      { headers: { 'Idempotency-Key': key } },
    );

    expect(repeated.status).toBe(200);
    expect(await repeated.json()).toMatchObject({ reply: 'Answer for K' });
    expect(ai.run).not.toHaveBeenCalled();
    expect(await pairCount(id)).toBe(150);
  });
});

describe('US-17. Журнал и настройка подгрузки', () => {
  it('AC-74 журнал подгрузки: число записей и токены, без текстов', async () => {
    const id = await conversationWithFact();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await chat(scriptedAi(), ['Как называется проект Борей?'], id);

    const completed = completedEvent(log);
    expect(completed.recallHits).toEqual({ facts: 1, pairs: 1 });
    expect(completed.recallTokens).toBeGreaterThan(0);
    expect(JSON.stringify(logEvents(log))).not.toMatch(/Борей|Как называется/);
  });

  it('AC-75 «Recall, tokens» = 0 выключает поиск, значение вне границ отклоняется', async () => {
    const id = await conversationWithFact();
    expect((await saveSettings({ values: { recallTokens: 0 } })).status).toBe(200);
    const ai = scriptedAi();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await chat(ai, ['Как называется мой проект?'], id);

    expect(recallBlock(replyInputs(ai)[0])).toBeUndefined();
    expect(completedEvent(log).recallSkipped).toBe('disabled');

    const tooLarge = await saveSettings({ values: { recallTokens: 1200 } });
    const problem = await expectProblem(tooLarge, 400, 'VALIDATION_ERROR');
    expect(problem.field).toBe('values.recallTokens');
  });

  it('AC-80 подгрузка не помещается в бюджет промпта', async () => {
    const before = await adminState();

    const response = await saveSettings({
      values: { promptBudgetTokens: 6000, recallTokens: 1000 },
    });

    const problem = await expectProblem(response, 400, 'VALIDATION_ERROR');
    expect(problem.field).toBe('values.promptBudgetTokens');
    const after = await adminState();
    expect(after.values).toEqual(before.values);
  });
});
