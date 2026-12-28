// Приёмочные тесты API: язык ответа и поиск только по делу (US-34…US-36).
// Спецификация: docs/specs/answer-language.md, ADR-0014. Критерии и тесты утверждены инженером
// 2026-12-26. Изменять только по явному запросу инженера (DEV-03). Страница AC-156 —
// в Playwright (answer-language.spec.js). Поведение настоящей модели (NFR-47…NFR-49) — eval.

import { reset } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chat,
  expectProblem,
  history,
  isToolStep,
  modelAnswer,
  modelSearch,
  request,
  scriptedAi,
} from './support/api.js';
import {
  PAIR_REPLY,
  completedEvent,
  replyInputs,
  searchResults,
  sql,
  useSmallWindow,
} from './support/memory.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

const PROJECT = 'Мой проект называется Сокол';
const QUESTION = 'What was my project called?';
const systemOf = (input) => input.messages[0].content;
const captureLog = () => vi.spyOn(console, 'log').mockImplementation(() => {});

// Разговор, где русская пара PROJECT уже вне окна: искать есть что.
async function earlyRussianProject() {
  await useSmallWindow();
  const ai = scriptedAi({ replies: [modelAnswer(PAIR_REPLY)] });
  return chat(ai, ['question 01', PROJECT, 'question 03', 'question 04', 'question 05']);
}

describe('US-34. Ответ на языке вопроса', () => {
  it('AC-153 модель получает порядок выбора языка, требования отвечать на английском нет', async () => {
    const id = await earlyRussianProject();
    const ai = scriptedAi({ replies: [modelSearch('проект'), modelAnswer('Сокол.')] });

    await chat(ai, ['Как называется мой проект?'], id);

    const inputs = replyInputs(ai);
    expect(inputs).toHaveLength(2);
    for (const input of inputs) {
      const system = systemOf(input);
      const order = [
        /asked you to use/,
        /language of the visitor's latest message/,
        /else English/,
      ];
      const positions = order.map((rule) => system.search(rule));
      expect(positions.every((position) => position >= 0)).toBe(true);
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
      expect(system).toMatch(/never transliterate/i);
      expect(system).not.toMatch(/always answer in English/i);
      expect(JSON.stringify(input.response_format ?? '')).not.toMatch(/английск|English/i);
    }
  });

  it('AC-154 ответ на русском доходит и хранится без изменений', async () => {
    const reply = 'Столица Италии — Рим. Ещё вопросы?';
    const ai = scriptedAi({ replies: [modelAnswer(reply)] });

    const response = await request(ai, { text: 'Какая столица Италии?' });

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.reply).toBe(reply);
    const { messages } = await (await history(body.conversationId)).json();
    expect(messages[0]).toMatchObject({ text: 'Какая столица Италии?', reply });
  });

  it('AC-156 модель недоступна: 503 на сообщение на русском', async () => {
    const ai = scriptedAi({ replies: [new Error('down')] });

    const response = await request(ai, { text: 'Привет, как дела?' });

    await expectProblem(response, 503, 'MODEL_UNAVAILABLE');
  });

  it('AC-157 ответ дважды обрезан пределом токенов: 502 без обрезанного текста', async () => {
    const cut = { response: '{"reply": "Барометр измеряет давление возд', usage: {} };
    const ai = scriptedAi({ replies: [cut] });

    const response = await request(ai, { text: 'Как работает барометр?' });

    expect(await response.clone().text()).not.toContain('Барометр');
    await expectProblem(response, 502, 'MODEL_BAD_OUTPUT');
    expect(replyInputs(ai)).toHaveLength(2);
  });
});

describe('US-35. Поиск после смены языка', () => {
  it('AC-158 слова на двух языках находят русскую пару, модель о них предупреждена', async () => {
    const id = await earlyRussianProject();
    const ai = scriptedAi({
      replies: [modelSearch('project name проект название'), modelAnswer('Sokol.')],
    });

    await chat(ai, [QUESTION], id);

    const [first, second] = replyInputs(ai);
    expect(JSON.stringify(first.tools)).toMatch(/several languages/);
    expect(searchResults(second)[0].content).toContain(`Visitor: ${PROJECT}`);
  });

  it('AC-159 слова только на другом языке: «No matches.», ответ приходит', async () => {
    const id = await earlyRussianProject();
    const ai = scriptedAi({
      replies: [modelSearch('project name'), modelAnswer('I do not remember it.')],
    });

    const response = await request(ai, { text: QUESTION, conversationId: id });

    expect(response.status).toBe(200);
    expect(searchResults(replyInputs(ai)[1])[0].content).toContain('No matches.');
  });

  it('AC-160 поиск не работает: «Search unavailable.», ответ приходит', async () => {
    const id = await earlyRussianProject();
    await sql(id, 'DROP TABLE memory_index');
    await sql(id, 'CREATE TABLE memory_index (body, source, ref)');
    captureLog();
    const ai = scriptedAi({
      replies: [modelSearch('project проект'), modelAnswer('I do not remember it.')],
    });

    const response = await request(ai, { text: QUESTION, conversationId: id });

    expect(response.status).toBe(200);
    expect(searchResults(replyInputs(ai)[1])[0].content).toContain('Search unavailable.');
  });
});

describe('US-36. Обычные сообщения не вызывают поиск', () => {
  it('AC-161 модель получает правило, когда искать и когда нет, инструмент — в поле tools', async () => {
    const id = await earlyRussianProject();
    const ai = scriptedAi();

    await chat(ai, ['Translate "good morning" into Spanish'], id);

    const [input] = replyInputs(ai);
    expect(systemOf(input)).toMatch(/Reply at once/);
    expect(input.tools.map(({ function: { name } }) => name)).toEqual(['search_history']);
    const { description } = input.tools[0].function;
    expect(description).toMatch(/only (when|if) the visitor asks about something said earlier/i);
    expect(description).toMatch(/Do not call it for greetings, general questions/);
  });

  it('AC-162 обычный вопрос, когда искать есть что: один вызов ответа', async () => {
    const id = await earlyRussianProject();
    const ai = scriptedAi({ replies: [{ response: 'Buenos días.', usage: {} }] });
    const log = captureLog();

    await chat(ai, ['Translate "good morning" into Spanish'], id);

    expect(replyInputs(ai)).toHaveLength(1);
    expect(completedEvent(log)).toMatchObject({ agentSteps: 1, toolCalls: 0 });
  });

  it.each([1, 2, 3])('AC-163 модель просит поиск снова и снова: лимит %i', async (limit) => {
    const id = await earlyRussianProject();
    await useSmallWindow({ historySearches: limit });
    const replies = ['alpha', 'beta', 'gamma'].slice(0, limit).map(modelSearch);
    const ai = scriptedAi({ replies: [...replies, modelAnswer('Hello!')] });
    const log = captureLog();

    const response = await request(ai, { text: 'Hi!', conversationId: id });

    expect(response.status).toBe(200);
    expect(completedEvent(log)).toMatchObject({ toolCalls: limit, stepsExhausted: true });
  });

  it('AC-164 искать нечего: описания search_history в промпте нет', async () => {
    const ai = scriptedAi();

    await chat(ai, ['Привет!']);

    expect(systemOf(replyInputs(ai)[0])).not.toContain('search_history');
  });

  it('AC-165 настройки по умолчанию: один поиск, затем вызов без инструмента', async () => {
    const id = await earlyRussianProject();
    const ai = scriptedAi({ replies: [modelSearch('проект'), modelAnswer('Sokol.')] });
    const log = captureLog();

    const response = await request(ai, { text: QUESTION, conversationId: id });

    expect(response.status).toBe(200);
    const last = replyInputs(ai)[1];
    expect(isToolStep(last)).toBe(false);
    expect(systemOf(last)).toContain('Search is no longer available');
    expect(completedEvent(log)).toMatchObject({ agentSteps: 2, toolCalls: 1 });
  });
});
