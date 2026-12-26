// Приёмочные тесты API этапа 9: роли сообщений и закреплённые факты.
// Спецификация: docs/specs/pinned-facts.md, ADR-0011. Изменять только по явному запросу
// инженера (DEV-03). Тесты добавлены с разрешения инженера 2026-12-21.
//
// Извлечение фактов идёт в фоне после ответа (FR-96): тесты, которым оно нужно, передают
// ExecutionContext и ждут фоновую работу (chatWithFacts). Числа токенов задаются эмодзи
// (support/tokens.js): одно эмодзи — 2 токена.

import { createExecutionContext, reset, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import extractPrompt from '../../prompts/web-chat/all-models/extract-facts.md';
import {
  chat,
  chatWithFacts,
  inputsOf,
  isExtractCall,
  isSummaryCall,
  modelAnswer,
  modelSearch,
  modelFacts,
  modelSummary,
  request,
  scriptedAi,
} from './support/api.js';
import { saveSettings } from './support/admin.js';
import {
  ACK,
  activeFacts,
  completedEvent,
  facts,
  logEvents,
  pinnedBlock,
  searchResults,
  replyInputs,
  summaryBlock,
  useSmallWindow,
} from './support/memory.js';
import { emojiTokens } from './support/tokens.js';

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await reset();
});

const fact = (kind, text) => ({ kind, text });
const ANNA = fact('visitor', 'The visitor is called Anna.');
const SHORT = fact('preference', 'The visitor wants short answers.');

const extractInputs = (ai) => inputsOf(ai).filter(isExtractCall);
const answerInputs = (ai) => replyInputs(ai).filter((input) => !isExtractCall(input));
const lastAnswer = (ai) => answerInputs(ai).at(-1);
const roles = (input) => input.messages.map(({ role }) => role);

function captureLog() {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  return log;
}

const eventsNamed = (log, name) => logEvents(log).filter(({ event }) => event === name);

async function saved(values) {
  const response = await saveSettings({ values });
  expect(response.status).toBe(200);
}

describe('US-24. Факты в каждом промпте и порядок ролей', () => {
  it('AC-108 факт в каждом промпте', async () => {
    const ai = scriptedAi({ extractions: [modelFacts([ANNA]), modelFacts([])] });
    const id = await chatWithFacts(ai, ['My name is Anna.']);
    const log = captureLog();

    await chatWithFacts(ai, ['What is my name?'], id);

    expect(pinnedBlock(lastAnswer(ai))?.content).toContain(ANNA.text);
    expect(completedEvent(log)).toMatchObject({ pinnedFacts: 1 });
    expect(completedEvent(log).pinnedFactsTokens).toBeGreaterThan(0);
  });

  it('AC-109 блок — новейшие факты целиком в пределах бюджета, старые находятся поиском', async () => {
    // Факт ~60 токенов: в бюджет 150 помещаются два новейших, первый — нет.
    await saved({ pinnedFactsTokens: 150 });
    const oldest = fact('detail', `The project is called Boreas ${emojiTokens(50)}`);
    const middle = fact('detail', `The deadline is in May ${emojiTokens(50)}`);
    const newest = fact('detail', `The budget is 2750 euros ${emojiTokens(50)}`);
    const ai = scriptedAi({
      extractions: [
        modelFacts([oldest]),
        modelFacts([middle]),
        modelFacts([newest]),
        modelFacts([]),
      ],
    });
    const id = await chatWithFacts(ai, ['first', 'second', 'third']);
    const log = captureLog();
    // Этап 10 (изменено с разрешения инженера 2026-12-21): старый факт находит search_history.
    const ask = scriptedAi({
      replies: [modelSearch('Boreas project'), modelAnswer('ok')],
      extractions: [modelFacts([])],
    });

    await chatWithFacts(ask, ['What is the Boreas project?'], id);

    const block = pinnedBlock(lastAnswer(ask)).content;
    expect(block).toContain('The budget is 2750 euros');
    expect(block).toContain('The deadline is in May');
    expect(block).not.toContain('Boreas');
    expect(block.indexOf('deadline')).toBeLessThan(block.indexOf('budget'));
    expect(completedEvent(log).pinnedFactsTokens).toBeLessThanOrEqual(150);
    expect(searchResults(lastAnswer(ask))[0].content).toContain('The project is called Boreas');
  });

  it('AC-110 порядок ролей: system, факты, Noted, сводка, Noted, окно, вопрос', async () => {
    await useSmallWindow({ recallTokens: 0 });
    const reply = emojiTokens(200);
    const ai = scriptedAi({
      replies: [modelAnswer(reply)],
      summaries: [modelSummary('The visitor asked numbered questions.')],
      extractions: [modelFacts([ANNA]), modelFacts([])],
    });
    const id = await chatWithFacts(ai, ['My name is Anna.', 'question 02', 'question 03']);
    expect(inputsOf(ai).filter(isSummaryCall)).toHaveLength(0);

    // Сводка появляется после ответа на 04 и видна в следующем промпте (FR-127, изменено с разрешения инженера 2026-12-25).
    await chatWithFacts(ai, ['question 04', 'question 05'], id);

    const input = lastAnswer(ai);
    expect(inputsOf(ai).filter(isSummaryCall)).toHaveLength(1);
    expect(roles(input).slice(0, 5)).toEqual(['system', 'user', 'assistant', 'user', 'assistant']);
    expect(input.messages[1]).toBe(pinnedBlock(input));
    expect(input.messages[2]).toEqual({ role: 'assistant', content: ACK });
    expect(input.messages[3]).toBe(summaryBlock(input));
    expect(input.messages[4]).toEqual({ role: 'assistant', content: ACK });
    expect(input.messages.at(-1)).toEqual({ role: 'user', content: 'question 05' });
    expect(roles(input).filter((role) => role === 'system')).toHaveLength(1);
    // После блоков — пары окна user / assistant.
    expect(roles(input).slice(5, -1)).toEqual(['user', 'assistant', 'user', 'assistant']);
  });

  it('AC-111 пустые части пропускаются', async () => {
    const ai = scriptedAi();
    const id = await chat(ai, ['Hello']);
    ai.run.mockClear();

    await chat(ai, ['How are you?'], id);

    const input = lastAnswer(ai);
    expect(roles(input)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(input.messages.map(({ content }) => content)).not.toContain(ACK);
  });

  it('AC-112 блок фактов входит в размер промпта для выбора шага', async () => {
    // Подгрузка выключена, бюджет окна 6 000. Четыре пары (~3 650) и системный промпт ниже
    // порога 4 800, а с блоком из трёх фактов по ~300 токенов — выше.
    await saved({ windowMaxTokens: 6000, recallTokens: 0, pinnedFactsTokens: 1000 });
    const big = (letter) => fact('detail', `${letter} ${emojiTokens(296)}`);
    const ai = scriptedAi({
      replies: [modelAnswer(emojiTokens(900))],
      summaries: [modelSummary('The visitor asked numbered questions.')],
      extractions: [modelFacts([big('A'), big('B'), big('C')]), modelFacts([])],
    });
    const id = await chatWithFacts(ai, [
      'question 01',
      'question 02',
      'question 03',
      'question 04',
    ]);
    expect(inputsOf(ai).filter(isSummaryCall)).toHaveLength(0);
    const log = captureLog();

    await chatWithFacts(ai, ['question 05'], id);

    expect(inputsOf(ai).filter(isSummaryCall)).toHaveLength(1);
    expect(completedEvent(log)).toMatchObject({ memoryStep: 'fold', memoryTrigger: 'threshold' });
  });

  it('AC-113 вызов сводки получает факты, ответ сводки без facts принимается', async () => {
    await useSmallWindow();
    const ai = scriptedAi({
      replies: [modelAnswer(emojiTokens(200))],
      summaries: [modelSummary('The visitor asked numbered questions.')],
      extractions: [modelFacts([ANNA]), modelFacts([])],
    });

    await chatWithFacts(ai, [
      'My name is Anna.',
      'question 02',
      'question 03',
      'question 04',
      'question 05',
    ]);

    const [fold] = inputsOf(ai).filter(isSummaryCall);
    const input = JSON.parse(fold.messages.at(-1).content);
    expect(input.pinned_facts).toEqual([ANNA.text]);
    expect(fold.response_format.json_schema.properties).not.toHaveProperty('facts');
    // Ответ сводки без facts принят: сводка в промпте следующего сообщения (FR-127,
    // изменено с разрешения инженера 2026-12-25).
    expect(summaryBlock(lastAnswer(ai))?.content).toContain(
      'The visitor asked numbered questions.',
    );
  });
});

describe('US-25. Извлечение фактов после каждого ответа', () => {
  it('AC-114 извлечение после первого же ответа', async () => {
    const ai = scriptedAi({
      replies: [modelAnswer('Nice to meet you, Anna.')],
      extractions: [modelFacts([ANNA, SHORT]), modelFacts([])],
    });

    const id = await chatWithFacts(ai, ['My name is Anna, keep answers short.']);

    const [extract] = extractInputs(ai);
    expect(extract.messages[0]).toEqual({ role: 'system', content: extractPrompt.trim() });
    const input = JSON.parse(extract.messages[1].content);
    expect(input).toMatchObject({
      facts: [],
      visitor: 'My name is Anna, keep answers short.',
      assistant: 'Nice to meet you, Anna.',
    });
    expect(await facts(id)).toEqual([
      { kind: 'visitor', text: ANNA.text, first_pair: 0, last_pair: 0 },
      { kind: 'preference', text: SHORT.text, first_pair: 0, last_pair: 0 },
    ]);

    await chatWithFacts(ai, ['What is my name?'], id);

    const block = pinnedBlock(lastAnswer(ai)).content;
    expect(block).toContain(ANNA.text);
    expect(block).toContain(SHORT.text);
  });

  it('AC-115 ответ и следующее сообщение не ждут извлечения', async () => {
    let release;
    const slow = () =>
      new Promise((resolve) => {
        release = () => resolve(modelFacts([ANNA]));
      });
    const ai = scriptedAi({ extractions: [slow, modelFacts([])] });
    const ctx = createExecutionContext();

    const first = await request(ai, { text: 'My name is Anna.' }, { ctx });

    expect(first.status).toBe(200);
    const { conversationId } = await first.json();
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    const second = await request(ai, { text: 'And you?', conversationId });
    expect(second.status).toBe(200);
    expect(await facts(conversationId)).toEqual([]);

    release();
    await waitOnExecutionContext(ctx);
    expect(await activeFacts(conversationId)).toHaveLength(1);
  });

  it('AC-116 устаревший факт не входит в блок и в поиск', async () => {
    const tuesday = fact('decision', 'The meeting is on Tuesday.');
    const thursday = fact('decision', 'The meeting is on Thursday.');
    // Часть пар уходит из окна, чтобы поиск был доступен (FR-133, изменено с разрешения инженера 2026-12-25).
    await useSmallWindow();
    const ai = scriptedAi({
      replies: [modelAnswer(emojiTokens(200))],
      extractions: [modelFacts([tuesday]), modelFacts([thursday], [1]), modelFacts([])],
    });
    const id = await chatWithFacts(ai, [
      'Meeting on Tuesday.',
      'The meeting moved to Thursday.',
      'question 03',
      'question 04',
    ]);

    const second = JSON.parse(extractInputs(ai)[1].messages[1].content);
    expect(second.facts).toEqual([{ number: 1, kind: 'decision', text: tuesday.text }]);
    expect((await activeFacts(id)).map(({ text }) => text)).toEqual([thursday.text]);
    expect(await facts(id)).toHaveLength(2);

    // Этап 10 (изменено с разрешения инженера 2026-12-21): поиск — инструмент search_history.
    const ask = scriptedAi({
      replies: [modelSearch('meeting Tuesday'), modelAnswer('ok')],
      extractions: [modelFacts([])],
    });
    await chatWithFacts(ask, ['When is the meeting on Tuesday?'], id);

    const input = lastAnswer(ask);
    expect(pinnedBlock(input).content).toContain(thursday.text);
    expect(pinnedBlock(input).content).not.toContain('Tuesday.');
    expect(searchResults(input)[0].content).not.toContain(tuesday.text);
    expect(JSON.parse(extractInputs(ask)[0].messages[1].content).facts).toEqual([
      { number: 2, kind: 'decision', text: thursday.text },
    ]);
  });

  it('AC-117 сбой извлечения: ответ приходит, факты не меняются, в журнале причина без текстов', async () => {
    const log = captureLog();
    const unavailable = scriptedAi({ extractions: [new Error('Workers AI is down')] });
    const id = await chatWithFacts(unavailable, ['My name is Anna.']);
    const broken = scriptedAi({ extractions: [{ response: 'not facts' }] });

    await chatWithFacts(broken, ['I live in Tallinn.'], id);

    expect(await facts(id)).toEqual([]);
    const failed = eventsNamed(log, 'facts.extract_failed');
    expect(failed.map(({ reason }) => reason)).toEqual(['error', 'bad_output']);
    expect(JSON.stringify(logEvents(log))).not.toMatch(/Anna|Tallinn/);
  });

  it('AC-117 журнал facts.extracted: числа без текстов, неверный факт отброшен', async () => {
    const log = captureLog();
    const ai = scriptedAi({
      extractions: [
        modelFacts([ANNA, fact('mood', 'The visitor is happy.'), fact('detail', '   ')]),
        modelFacts([]),
      ],
    });

    const id = await chatWithFacts(ai, ['My name is Anna.']);

    expect((await activeFacts(id)).map(({ text }) => text)).toEqual([ANNA.text]);
    const [extracted] = eventsNamed(log, 'facts.extracted');
    expect(extracted).toMatchObject({ saved: 1, outdated: 0, rejected: 2 });
    expect(extracted.inputTokens).toBeGreaterThan(0);
    expect(JSON.stringify(logEvents(log))).not.toMatch(/Anna|happy/);
  });
});
