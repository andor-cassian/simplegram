// Приёмочные тесты API этапа 6: факты и подгрузка из долговременной памяти (US-15).
// Этап 9: AC-66, AC-67, AC-69 изменены с разрешения инженера 2026-12-21 (docs/specs/pinned-facts.md).
// Спецификация: docs/specs/long-term-memory.md, ADR-0008. Изменять только по явному запросу
// инженера (DEV-03). Тесты добавлены с разрешения инженера 2026-12-15.

import { reset } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  modelAnswer,
  modelSearch,
  modelSummary,
  modelFacts,
  scriptedAi,
  request,
  chat,
  chatWithFacts,
  history,
  inputsOf,
  isSummaryCall,
} from './support/api.js';
import {
  PAIR_REPLY,
  completedEvent,
  facts,
  logEvents,
  pairCount,
  replyInputs,
  searchResults,
  sql,
  useSmallWindow,
} from './support/memory.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

const PROJECT = 'Мой проект называется Борей';
const smallPairs = (first, ...rest) => [first, ...rest.map((n) => `question 0${n}`)];

describe('US-15. Факты и подгрузка из долговременной памяти', () => {
  // Этап 9 (изменено с разрешения инженера 2026-12-21): факты сохраняет вызов извлечения после
  // каждого ответа (FR-96), а не фолд; источник факта — пара, по которой шло извлечение (FR-99).
  it('AC-66 факты сохраняются с видом, текстом и номером пары-источника', async () => {
    const ai = scriptedAi({
      extractions: [
        modelFacts([]),
        modelFacts([]),
        modelFacts([
          { kind: 'detail', text: 'Проект называется Борей.' },
          { kind: 'visitor', text: 'Посетитель — инженер.' },
          { kind: 'decision', text: 'Посетитель выбрал SQLite.' },
        ]),
      ],
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    const id = await chatWithFacts(ai, smallPairs(PROJECT, 2, 3));

    expect(await facts(id)).toEqual([
      { kind: 'detail', text: 'Проект называется Борей.', first_pair: 2, last_pair: 2 },
      { kind: 'visitor', text: 'Посетитель — инженер.', first_pair: 2, last_pair: 2 },
      { kind: 'decision', text: 'Посетитель выбрал SQLite.', first_pair: 2, last_pair: 2 },
    ]);
    const extracted = logEvents(log).filter(({ event }) => event === 'facts.extracted');
    expect(extracted.map(({ saved }) => saved)).toEqual([0, 0, 3]);
  });

  it('AC-67 повторный факт, факт с пустым текстом и неизвестного вида отбрасываются', async () => {
    const ai = scriptedAi({
      extractions: [
        modelFacts([{ kind: 'detail', text: 'Проект называется Борей.' }]),
        modelFacts([
          { kind: 'detail', text: '  проект называется   борей ' },
          { kind: 'detail', text: '' },
          { kind: 'mood', text: 'Посетитель доволен.' },
          { kind: 'decision', text: 'Посетитель выбрал SQLite.' },
        ]),
      ],
    });

    const id = await chatWithFacts(ai, smallPairs(PROJECT, 2));

    expect((await facts(id)).map(({ text }) => text)).toEqual([
      'Проект называется Борей.',
      'Посетитель выбрал SQLite.',
    ]);
    expect(await pairCount(id)).toBe(2);
  });

  // Сбой сводки больше не мешает ответу (FR-128, изменено с разрешения инженера 2026-12-25).
  it('AC-68 сбой вызова сводки: ответ приходит, сводка и окно не меняются, факты не появляются', async () => {
    await useSmallWindow();
    const id = await chat(
      scriptedAi({ replies: [modelAnswer(PAIR_REPLY)] }),
      smallPairs(PROJECT, 2, 3),
    );
    const broken = scriptedAi({ summaries: [{ response: 'not a summary' }] });

    await chat(broken, ['question 04'], id);

    expect(inputsOf(broken).filter(isSummaryCall)).toHaveLength(2);
    expect(await facts(id)).toEqual([]);
    expect(await pairCount(id)).toBe(4);
    const state = Object.fromEntries(
      (await sql(id, 'SELECT key, value FROM state')).map(({ key, value }) => [
        key,
        JSON.parse(value),
      ]),
    );
    expect(state.meta.summary).toBe('');
    expect(state.window.map(({ text }) => text)).toEqual(smallPairs(PROJECT, 2, 3, 4));
  });

  // Этап 10 (AC-69…AC-73 изменены с разрешения инженера 2026-12-21, docs/specs/agent-loop.md):
  // автоматической подгрузки нет, деталь вне окна находит инструмент search_history по запросу
  // модели; результат — сообщение user <search_results> после вопроса (FR-108, FR-109).
  it('AC-69 деталь вне окна и сводки находится поиском, результат после вопроса', async () => {
    await useSmallWindow();
    const ai = scriptedAi({
      replies: [modelAnswer(PAIR_REPLY)],
      summaries: [modelSummary('The visitor asked several questions.')],
    });
    const id = await chat(ai, smallPairs(PROJECT, 2, 3, 4));
    const ask = scriptedAi({ replies: [modelSearch('Борей'), modelAnswer('Борей')] });

    await chat(ask, ['Как называется мой проект?'], id);

    const [search, final] = replyInputs(ask);
    expect(searchResults(search)).toEqual([]);
    const [block] = searchResults(final);
    expect(block.content).toContain(PROJECT);
    expect(final.messages[1].content).toContain('The visitor asked several questions.');
    expect(final.messages[1].content).not.toContain('Борей');
    const question = final.messages.findIndex(
      ({ content }) => content === 'Как называется мой проект?',
    );
    expect(final.messages.indexOf(block)).toBe(question + 2);
    expect(final.messages[question + 1].role).toBe('assistant');
  });

  it('AC-70 запрос без значимых слов: поиска нет, модель получает «No search terms in query.»', async () => {
    await useSmallWindow();
    const ai = scriptedAi({ replies: [modelAnswer(PAIR_REPLY)] });
    const id = await chat(ai, smallPairs(PROJECT, 2, 3, 4));
    const ask = scriptedAi({ replies: [modelSearch('ок, спасибо'), modelAnswer('ok')] });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await chat(ask, ['ок, спасибо'], id);

    const [block] = searchResults(replyInputs(ask)[1]);
    expect(block.content).toContain('No search terms in query.');
    const called = logEvents(log).find(({ event }) => event === 'tool.called');
    expect(called).toMatchObject({
      tool: 'search_history',
      terms: 0,
      hits: 0,
      outcome: 'no_terms',
    });
  });

  it('AC-71 пара, которая ещё в окне, в результат поиска не попадает', async () => {
    // Более старые пары уже свёрнуты: иначе инструмента нет (FR-133, изменено с разрешения инженера 2026-12-25).
    await useSmallWindow();
    const ai = scriptedAi({ replies: [modelAnswer(PAIR_REPLY)] });
    const id = await chat(ai, [...smallPairs('question 01', 2, 3, 4), PROJECT]);
    const ask = scriptedAi({ replies: [modelSearch('Борей'), modelAnswer('ok')] });

    await chat(ask, ['Как называется мой проект?'], id);

    const [block] = searchResults(replyInputs(ask)[1]);
    expect(block.content).not.toContain('Борей');
    expect(block.content).toContain('No matches.');
  });

  it('AC-72 результат не больше бюджета поиска, пары целиком', async () => {
    await useSmallWindow();
    const ai = scriptedAi({ replies: [modelAnswer(PAIR_REPLY)] });
    const texts = [1, 2, 3, 4, 5, 6, 7].map((n) => `Борей, вопрос ${n}`);
    const id = await chat(ai, texts);
    const ask = scriptedAi({ replies: [modelSearch('Борей'), modelAnswer('ok')] });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await chat(ask, ['Расскажи про Борей'], id);

    // Вне окна шесть пар по ~215 токенов: в 500 токенов помещаются не больше двух.
    const [block] = searchResults(replyInputs(ask)[1]);
    const visitorLines = block.content.match(/Visitor: Борей, вопрос \d/g);
    expect(visitorLines.length).toBeGreaterThanOrEqual(1);
    expect(visitorLines.length).toBeLessThanOrEqual(2);
    expect(block.content.match(/Assistant: /g)).toHaveLength(visitorLines.length);
    const completed = completedEvent(log);
    expect(completed.toolTokens).toBeGreaterThan(0);
    expect(completed.toolTokens).toBeLessThanOrEqual(500);
    expect(completed.toolHits).toEqual({ facts: 0, pairs: visitorLines.length });
  });

  it('AC-73 сбой поиска не мешает ответу, в журнале tool.failed без текста', async () => {
    await useSmallWindow();
    const ai = scriptedAi({ replies: [modelAnswer(PAIR_REPLY)] });
    const id = await chat(ai, smallPairs(PROJECT, 2, 3, 4));
    // Индекс подменяется обычной таблицей: запись в неё проходит, поиск MATCH падает.
    await sql(id, 'DROP TABLE memory_index');
    await sql(id, 'CREATE TABLE memory_index (body, source, ref)');
    const ask = scriptedAi({ replies: [modelSearch('Борей'), modelAnswer('ok')] });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    const response = await request(ask, {
      text: 'Как называется мой проект?',
      conversationId: id,
    });

    expect(response.status).toBe(200);
    const [block] = searchResults(replyInputs(ask)[1]);
    expect(block.content).toContain('Search unavailable.');
    const failed = logEvents(log).find(({ event }) => event === 'tool.failed');
    expect(failed).toMatchObject({ step: 1 });
    expect(JSON.stringify(logEvents(log))).not.toContain('Борей');
    expect((await (await history(id)).json()).messages).toHaveLength(5);
  });
});
