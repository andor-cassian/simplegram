// Приёмочные тесты API памяти чата, этап 3: окно, сводка, компактинг. Спецификация: docs/specs/web-chat.md.
// Изменять только по явному запросу инженера (DEV-03).
// Тесты добавлены с разрешения инженера 2026-12-10.

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MODEL_ID,
  PROMPT_BUDGET_CHARS,
  modelAnswer,
  modelSummary,
  isSummaryCall,
  inputsOf,
  promptLength,
  userTexts,
  scriptedAi,
  request,
  history,
  chat,
  numbered,
  expectProblem,
} from './support/api.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('US-05. Память разговора', () => {
  it('AC-21 модель получает прошлую пару перед новым вопросом', async () => {
    const ai = scriptedAi({ replies: [modelAnswer('Nice to meet you, Ann!')] });
    const id = await chat(ai, ['My name is Ann']);

    await chat(ai, ['What is my name?'], id);

    const [model, input] = ai.run.mock.calls[1];
    expect(model).toBe(MODEL_ID);
    expect(input.messages.map(({ role }) => role)).toEqual(['system', 'user', 'assistant', 'user']);
    expect(input.messages[0].content.length).toBeGreaterThan(0);
    expect(input.messages[1].content).toBe('My name is Ann');
    expect(input.messages[2].content).toContain('Nice to meet you, Ann!');
    expect(input.messages[3]).toEqual({ role: 'user', content: 'What is my name?' });
    expect(input.max_tokens).toBe(400);
    expect(input.response_format.type).toBe('json_schema');
  });

  it('AC-22 при 10 парах в окне 5 старших сворачиваются в сводку, в окне остаётся 6', async () => {
    const summary = 'The visitor asked ten numbered questions.';
    const ai = scriptedAi({ summaries: [modelSummary(summary)] });
    const id = await chat(ai, numbered(1, 10));
    ai.run.mockClear();

    await chat(ai, ['question 11'], id);

    expect(ai.run).toHaveBeenCalledTimes(2);
    const [fold, reply] = inputsOf(ai);
    expect(isSummaryCall(fold)).toBe(true);
    const foldText = JSON.stringify(fold.messages);
    for (const question of numbered(1, 5)) expect(foldText).toContain(question);
    for (const question of numbered(6, 10)) expect(foldText).not.toContain(question);

    expect(isSummaryCall(reply)).toBe(false);
    expect(JSON.stringify(reply.messages)).toContain(summary);
    expect(userTexts(reply)).toEqual([...numbered(6, 10), 'question 11']);

    ai.run.mockClear();
    await chat(ai, ['question 12'], id);

    expect(ai.run).toHaveBeenCalledTimes(1);
    expect(userTexts(inputsOf(ai)[0])).toEqual([...numbered(6, 11), 'question 12']);
  });

  it('AC-23 при превышении бюджета весь контекст сжимается в одну сводку', async () => {
    const summary = 'Compact summary of the important facts.';
    const ai = scriptedAi({
      replies: [modelAnswer('r'.repeat(2000))],
      summaries: [modelSummary(summary)],
    });
    const longQuestion = (index) => `long-${index} ${'q'.repeat(980)}`;

    let id;
    let compactedAt = 0;
    for (let index = 1; index <= 6 && compactedAt === 0; index += 1) {
      const callsBefore = ai.run.mock.calls.length;
      id = await chat(ai, [longQuestion(index)], id);
      if (inputsOf(ai).slice(callsBefore).some(isSummaryCall)) compactedAt = index;
    }

    expect(compactedAt).toBeGreaterThan(1);
    const [compaction, reply] = inputsOf(ai).slice(-2);
    expect(isSummaryCall(compaction)).toBe(true);
    for (let index = 1; index < compactedAt; index += 1) {
      expect(JSON.stringify(compaction.messages)).toContain(`long-${index} `);
    }
    expect(reply.messages.some(({ role }) => role === 'assistant')).toBe(false);
    expect(userTexts(reply)).toEqual([longQuestion(compactedAt)]);
    expect(JSON.stringify(reply.messages)).toContain(summary);
    for (const input of inputsOf(ai).filter((call) => !isSummaryCall(call))) {
      expect(promptLength(input)).toBeLessThanOrEqual(PROMPT_BUDGET_CHARS);
    }
  });

  it('AC-24 сбой фолда даёт 503 без вызова модели для ответа, вопрос не сохраняется', async () => {
    const id = await chat(scriptedAi(), numbered(1, 10));
    const failing = scriptedAi({ summaries: [new Error('3040: capacity exceeded')] });

    const response = await request(failing, { text: 'question 11', conversationId: id });

    await expectProblem(response, 503, 'MODEL_UNAVAILABLE');
    expect(inputsOf(failing).every(isSummaryCall)).toBe(true);
    const { messages } = await (await history(id)).json();
    expect(messages).toHaveLength(10);
  });

  it('AC-24 фолд дважды не по схеме даёт 502, после Retry фолд выполняется и приходит ответ', async () => {
    const id = await chat(scriptedAi(), numbered(1, 10));
    const broken = scriptedAi({ summaries: [{ response: 'not a summary' }] });

    await expectProblem(
      await request(broken, { text: 'question 11', conversationId: id }),
      502,
      'MODEL_BAD_OUTPUT',
    );
    expect(broken.run).toHaveBeenCalledTimes(2);
    expect(inputsOf(broken).every(isSummaryCall)).toBe(true);

    const working = scriptedAi({ replies: [modelAnswer('Answer 11')] });
    const retry = await request(working, { text: 'question 11', conversationId: id });

    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ reply: 'Answer 11' });
    expect(working.run).toHaveBeenCalledTimes(2);
    const { messages } = await (await history(id)).json();
    expect(messages).toHaveLength(11);
    expect(messages.at(-1)).toEqual({ text: 'question 11', reply: 'Answer 11' });
  });

  it('AC-33 вопрос, на который модель не ответила, не попадает в память', async () => {
    const id = await chat(scriptedAi(), ['Hello']);
    const down = { run: vi.fn().mockRejectedValue(new Error('temporarily down')) };
    await expectProblem(
      await request(down, { text: 'My name is Ann', conversationId: id }),
      503,
      'MODEL_UNAVAILABLE',
    );

    const ai = scriptedAi();
    await chat(ai, ['What is my name?'], id);

    expect(JSON.stringify(inputsOf(ai))).not.toContain('Ann');
  });
});
