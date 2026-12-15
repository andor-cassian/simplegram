// Приёмочные тесты API этапа 6: факты и подгрузка из долговременной памяти (US-15).
// Спецификация: docs/specs/long-term-memory.md, ADR-0008. Изменять только по явному запросу
// инженера (DEV-03). Тесты добавлены с разрешения инженера 2026-12-15.

import { reset } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  modelAnswer,
  modelSummary,
  inputsOf,
  isSummaryCall,
  scriptedAi,
  request,
  chat,
  history,
  expectProblem,
} from './support/api.js';
import {
  PAIR_REPLY,
  completedEvent,
  facts,
  logEvents,
  pairCount,
  recallBlock,
  replyInputs,
  sql,
  summaryWithFacts,
  useSmallWindow,
} from './support/memory.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

const PROJECT = 'Мой проект называется Борей';
const smallPairs = (first, ...rest) => [first, ...rest.map((n) => `question 0${n}`)];

describe('US-15. Факты и подгрузка из долговременной памяти', () => {
  it('AC-66 фолд сохраняет факты с видом, текстом и номерами пар этого фолда', async () => {
    await useSmallWindow();
    const ai = scriptedAi({
      replies: [modelAnswer(PAIR_REPLY)],
      summaries: [
        summaryWithFacts('The visitor named the project.', [
          { kind: 'detail', text: 'Проект называется Борей.' },
          { kind: 'visitor', text: 'Посетитель — инженер.' },
          { kind: 'open_question', text: 'Не выбрана база данных.' },
        ]),
      ],
    });
    const id = await chat(ai, smallPairs(PROJECT, 2, 3));
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await chat(ai, ['question 04'], id);

    expect(inputsOf(ai).filter(isSummaryCall)).toHaveLength(1);
    expect(await facts(id)).toEqual([
      { kind: 'detail', text: 'Проект называется Борей.', first_pair: 0, last_pair: 1 },
      { kind: 'visitor', text: 'Посетитель — инженер.', first_pair: 0, last_pair: 1 },
      { kind: 'open_question', text: 'Не выбрана база данных.', first_pair: 0, last_pair: 1 },
    ]);
    expect(completedEvent(log).factsSaved).toBe(3);
  });

  it('AC-67 повторный факт, факт с пустым текстом и неизвестного вида отбрасываются', async () => {
    await useSmallWindow();
    const ai = scriptedAi({
      replies: [modelAnswer(PAIR_REPLY)],
      summaries: [
        summaryWithFacts('First summary.', [{ kind: 'detail', text: 'Проект называется Борей.' }]),
        summaryWithFacts('Second summary.', [
          { kind: 'detail', text: '  проект называется   борей ' },
          { kind: 'detail', text: '' },
          { kind: 'mood', text: 'Посетитель доволен.' },
          { kind: 'decision', text: 'Посетитель выбрал SQLite.' },
        ]),
      ],
    });

    const id = await chat(ai, smallPairs(PROJECT, 2, 3, 4, 5, 6));

    expect(inputsOf(ai).filter(isSummaryCall)).toHaveLength(2);
    expect((await facts(id)).map(({ text }) => text)).toEqual([
      'Проект называется Борей.',
      'Посетитель выбрал SQLite.',
    ]);
    expect(await pairCount(id)).toBe(6);
  });

  it('AC-68 сбой вызова сводки: 502, факты, сводка, окно и пара не сохраняются', async () => {
    await useSmallWindow();
    const id = await chat(
      scriptedAi({ replies: [modelAnswer(PAIR_REPLY)] }),
      smallPairs(PROJECT, 2, 3),
    );
    const before = await sql(id, 'SELECT key, value FROM state ORDER BY key');
    const broken = scriptedAi({ summaries: [{ response: 'not a summary' }] });

    await expectProblem(
      await request(broken, { text: 'question 04', conversationId: id }),
      502,
      'MODEL_BAD_OUTPUT',
    );

    expect(broken.run).toHaveBeenCalledTimes(2);
    expect(await facts(id)).toEqual([]);
    expect(await pairCount(id)).toBe(3);
    expect(await sql(id, 'SELECT key, value FROM state ORDER BY key')).toEqual(before);
  });

  it('AC-69 деталь вне окна и сводки подгружается блоком после сводки и перед окном', async () => {
    await useSmallWindow();
    const ai = scriptedAi({
      replies: [modelAnswer(PAIR_REPLY)],
      summaries: [modelSummary('The visitor asked several questions.')],
    });
    const id = await chat(ai, smallPairs(PROJECT, 2, 3, 4));
    ai.run.mockClear();

    await chat(ai, ['Как называется мой проект?'], id);

    const [reply] = replyInputs(ai);
    const block = recallBlock(reply);
    expect(block?.content).toContain(PROJECT);
    expect(reply.messages[1].content).toContain('The visitor asked several questions.');
    expect(reply.messages[1].content).not.toContain('Борей');
    expect(reply.messages.indexOf(block)).toBe(2);
    expect(reply.messages[3]).toMatchObject({ role: 'user', content: 'question 03' });
  });

  it('AC-70 вопрос без значимых слов: поиска нет, промпт без блока', async () => {
    await useSmallWindow();
    const ai = scriptedAi({ replies: [modelAnswer(PAIR_REPLY)] });
    const id = await chat(ai, smallPairs(PROJECT, 2, 3, 4));
    ai.run.mockClear();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await chat(ai, ['ок, спасибо'], id);

    expect(recallBlock(replyInputs(ai)[0])).toBeUndefined();
    expect(completedEvent(log).recallSkipped).toBe('no_terms');
  });

  it('AC-71 пара, которая ещё в окне, в блок не попадает', async () => {
    const ai = scriptedAi();
    const id = await chat(ai, [PROJECT, 'question 02']);
    ai.run.mockClear();

    await chat(ai, ['Как называется мой проект?'], id);

    const block = recallBlock(replyInputs(ai)[0]);
    expect(block?.content ?? '').not.toContain('Борей');
  });

  it('AC-72 блок не больше лимита подгрузки, пары целиком', async () => {
    await useSmallWindow();
    const ai = scriptedAi({ replies: [modelAnswer(PAIR_REPLY)] });
    const texts = [1, 2, 3, 4, 5, 6, 7].map((n) => `Борей, вопрос ${n}`);
    const id = await chat(ai, texts);
    ai.run.mockClear();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await chat(ai, ['Расскажи про Борей'], id);

    // Вне окна шесть пар по ~215 токенов: в 500 токенов помещаются не больше двух.
    const block = recallBlock(replyInputs(ai)[0]);
    const visitorLines = block.content.match(/Visitor: Борей, вопрос \d/g);
    expect(visitorLines.length).toBeGreaterThanOrEqual(1);
    expect(visitorLines.length).toBeLessThanOrEqual(2);
    const assistantLines = block.content.match(/Assistant: /g);
    expect(assistantLines).toHaveLength(visitorLines.length);
    const completed = completedEvent(log);
    expect(completed.recallTokens).toBeGreaterThan(0);
    expect(completed.recallTokens).toBeLessThanOrEqual(500);
    expect(completed.recallHits).toEqual({ facts: 0, pairs: visitorLines.length });
  });

  it('AC-73 сбой поиска не мешает ответу, в журнале memory.recall_failed без текста', async () => {
    await useSmallWindow();
    const ai = scriptedAi({ replies: [modelAnswer(PAIR_REPLY)] });
    const id = await chat(ai, smallPairs(PROJECT, 2, 3, 4));
    // Индекс подменяется обычной таблицей: запись в неё проходит, поиск MATCH падает.
    await sql(id, 'DROP TABLE memory_index');
    await sql(id, 'CREATE TABLE memory_index (body, source, ref)');
    ai.run.mockClear();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    const response = await request(ai, {
      text: 'Как называется мой проект?',
      conversationId: id,
    });

    expect(response.status).toBe(200);
    expect(recallBlock(replyInputs(ai)[0])).toBeUndefined();
    const failed = logEvents(log).find(({ event }) => event === 'memory.recall_failed');
    expect(failed).toBeDefined();
    expect(JSON.stringify(logEvents(log))).not.toContain('Борей');
    expect((await (await history(id)).json()).messages).toHaveLength(5);
  });
});
