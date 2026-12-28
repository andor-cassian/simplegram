// Приёмочные тесты ДЗ 7: десять шагов цикла и причины остановки (US-55, US-56).
// Спецификация: docs/specs/agent-steps.md. Критерии утверждены инженером 2026-12-28.
// Изменять только по явному запросу инженера (DEV-03). AC-250 — cost-estimate.test.js,
// AC-251 — проба на настоящей модели (scripts/probe-tools.js).

import { reset } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chat,
  expectProblem,
  modelAnswer,
  modelSearch,
  request,
  scriptedAi,
} from './support/api.js';
import { adminState, saveSettings } from './support/admin.js';
import { PAIR_REPLY, completedEvent, replyInputs, useSmallWindow } from './support/memory.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

const QUESTION = 'What was my project called?';
// Шаг с инструментом — схема AgentStep с полем action (FR-111).
const isToolStep = (input) => input.response_format.json_schema.properties.action !== undefined;
const captureLog = () => vi.spyOn(console, 'log').mockImplementation(() => {});
const WORDS = ['apple', 'river', 'stone', 'cloud', 'piano', 'tiger', 'lemon', 'candle', 'forest'];
const spending = (step, tokens) => ({
  ...step,
  usage: { prompt_tokens: tokens, completion_tokens: 100 },
});

// Разговор с парами вне окна: только тогда инструмент доступен (FR-133).
async function olderPairs() {
  await useSmallWindow({ historySearches: 9, recallTokens: 1000 });
  const ai = scriptedAi({ replies: [modelAnswer(PAIR_REPLY)] });
  return chat(ai, ['question 01', 'question 02', 'question 03', 'question 04', 'question 05']);
}

async function ask(replies) {
  const id = await olderPairs();
  const ai = scriptedAi({ replies });
  const log = captureLog();
  const response = await request(ai, { text: QUESTION, conversationId: id });
  expect(response.status).toBe(200);
  return {
    reply: (await response.json()).reply,
    toolSteps: replyInputs(ai).map(isToolStep),
    completed: completedEvent(log),
  };
}

describe('US-55. Агент ищет несколько раз', () => {
  it('AC-245 девять поисков, десятый вызов без инструмента, ответ приходит', async () => {
    const { reply, toolSteps, completed } = await ask([
      ...WORDS.map((word) => modelSearch(word)),
      modelAnswer('I do not remember.'),
    ]);

    expect(reply).toBe('I do not remember.');
    expect(toolSteps).toEqual([...Array(9).fill(true), false]);
    expect(completed).toMatchObject({ agentSteps: 10, toolCalls: 9, stopReason: 'searches' });
  });

  it('AC-246 граница в админке: 9 сохраняется, 10 отклоняется', async () => {
    expect((await saveSettings({ values: { historySearches: 9 } })).status).toBe(200);
    expect((await adminState()).values.historySearches).toBe(9);

    const response = await saveSettings({ values: { historySearches: 10 } });

    const problem = await expectProblem(response, 400, 'VALIDATION_ERROR');
    expect(problem.field).toBe('values.historySearches');
    expect((await adminState()).values.historySearches).toBe(9);
  });
});

describe('US-56. Расход сообщения ограничен', () => {
  it('AC-247 бюджета токенов на следующий поиск не хватает: ответ без инструмента', async () => {
    // После двух вызовов по 8 100 токенов третий с поиском и последний не помещаются в 30 000.
    const { reply, toolSteps, completed } = await ask([
      spending(modelSearch('apple'), 8000),
      spending(modelSearch('river'), 8000),
      spending(modelAnswer('Sorry.'), 8000),
    ]);

    expect(reply).toBe('Sorry.');
    expect(toolSteps).toEqual([true, true, false]);
    expect(completed).toMatchObject({ toolCalls: 2, stopReason: 'token_budget' });
  });

  it('AC-248 повтор запроса теми же словами: следующий вызов без инструмента', async () => {
    const { toolSteps, completed } = await ask([
      modelSearch('apple river'),
      modelSearch('river apple'),
      modelAnswer('Sorry.'),
    ]);

    expect(toolSteps).toEqual([true, true, false]);
    expect(completed).toMatchObject({ toolCalls: 2, stopReason: 'repeated' });
  });

  it('AC-249 модель ответила сама: один вызов, stopReason reply', async () => {
    const { toolSteps, completed } = await ask([modelAnswer('Hello.')]);

    expect(toolSteps).toEqual([true]);
    expect(completed).toMatchObject({ agentSteps: 1, toolCalls: 0, stopReason: 'reply' });
  });
});
