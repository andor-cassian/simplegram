import { describe, expect, it, vi } from 'vitest';
import { InvalidMessageTextError } from '../domain/message-text.js';
import { MEMORY_POLICY } from '../domain/memory-policy.js';
import { ModelBadOutputError, ModelUnavailableError } from './model-errors.js';
import { replyInConversation } from './reply-in-conversation.js';

// Блок сводки в теге с «Noted.» (этап 9, FR-90): два сообщения по 5 токенов накладных; токен — символ.
const summaryBlockTokens = (summary) =>
  `<conversation_summary>\n${summary}\n</conversation_summary>`.length + 'Noted.'.length + 2 * 5;

const PROMPTS = { system: 'SYSTEM', summarize: 'SUMMARIZE', compact: 'COMPACT' };
const EMPTY = { summary: '', window: [] };
const USAGE = { prompt_tokens: 10, completion_tokens: 4 };
const ok = (output) => ({ ok: true, output, usage: USAGE });

// Заглушка модели: отдельные очереди для ответа и для сводки, последний элемент повторяется.
function fakeModel({
  replies = [{ reply: 'Fine' }],
  summaries = [{ summary: 'Short summary.' }],
} = {}) {
  const queues = { reply: [...replies], summary: [...summaries] };
  const next = (queue) => (queue.length > 1 ? queue.shift() : queue[0]);
  return vi.fn(async ({ kind }) => {
    const item = next(kind === 'reply' ? queues.reply : queues.summary);
    return item?.ok === false ? item : ok(item);
  });
}

// Токенизатор для тестов: токен — символ.
const TOKENIZER = { count: (text) => text.length, truncate: (text, max) => text.slice(0, max) };

// Окно 900 токенов, после фолда 500: десять пар по 100 токенов сворачиваются до пяти.
const POLICY = { ...MEMORY_POLICY, windowMaxTokens: 900, windowAfterFoldTokens: 500 };

const pairs = (count, tokens = 100) =>
  Array.from({ length: count }, (_, index) => ({
    text: `q${index + 1}`,
    reply: `a${index + 1}`,
    tokens,
  }));

const run = (conversation, question, askModel, extra = {}) =>
  replyInConversation(conversation, question, {
    askModel,
    tokenizer: TOKENIZER,
    prompts: PROMPTS,
    attempts: 2,
    policy: POLICY,
    ...extra,
  });

describe('replyInConversation: reply', () => {
  it('sends the trimmed question and returns the new window with the pair', async () => {
    const askModel = fakeModel({ replies: [{ reply: '  Hi there \n' }] });

    const result = await run(EMPTY, '  Hello  ', askModel);

    expect(askModel).toHaveBeenCalledOnce();
    expect(askModel.mock.calls[0][0]).toEqual({
      kind: 'reply',
      withTool: false,
      timeoutMs: expect.any(Number),
      messages: [
        { role: 'system', content: 'SYSTEM' },
        { role: 'user', content: 'Hello' },
      ],
    });
    expect(result).toMatchObject({
      reply: 'Hi there',
      step: 'reply',
      attempts: 1,
      textLength: 5,
      usage: { inputTokens: 10, outputTokens: 4 },
      summary: '',
      summaryTokens: 0,
      window: [
        { text: 'Hello', reply: 'Hi there', tokens: 5 + 5 + '{"reply":"Hi there"}'.length + 5 },
      ],
    });
    // Накладная промпта 5 + системный промпт 6 + 5 + вопрос 5 + 5.
    expect(result.promptTokens).toBe(26);
  });

  it('accepts structured output that arrives as a JSON string', async () => {
    const result = await run(EMPTY, 'Hello', fakeModel({ replies: ['{"reply":"From a string"}'] }));
    expect(result.reply).toBe('From a string');
  });

  it.each([
    ['plain text instead of JSON', 'Sure!'],
    ['an empty reply', { reply: '' }],
    ['a whitespace reply', { reply: '   ' }],
    ['an extra field', { reply: 'Hi', note: 'x' }],
    ['a reply longer than 4000 characters', { reply: 'a'.repeat(4001) }],
    ['no output at all', undefined],
  ])('retries after %s and sums token usage', async (_name, badOutput) => {
    const result = await run(
      EMPTY,
      'Hello',
      fakeModel({ replies: [badOutput, { reply: 'Fixed' }] }),
    );

    expect(result).toMatchObject({ reply: 'Fixed', attempts: 2 });
    expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 8 });
  });

  it('throws ModelBadOutputError when every attempt is invalid', async () => {
    const askModel = fakeModel({ replies: ['nope', 'still nope'] });

    const failure = await run(EMPTY, 'Hello', askModel).catch((error) => error);

    expect(failure).toBeInstanceOf(ModelBadOutputError);
    expect(failure).toMatchObject({ attempts: 2, kind: 'reply' });
    expect(failure.usage).toEqual({ inputTokens: 20, outputTokens: 8 });
    expect(askModel).toHaveBeenCalledTimes(2);
  });

  it('turns an unavailable model into ModelUnavailableError with the reason', async () => {
    const askModel = fakeModel({ replies: [{ ok: false, reason: 'timeout' }] });

    const failure = await run(EMPTY, 'Hello', askModel).catch((error) => error);

    expect(failure).toBeInstanceOf(ModelUnavailableError);
    expect(failure).toMatchObject({ reason: 'timeout', kind: 'reply' });
  });

  it('rejects invalid text before calling the model', async () => {
    const askModel = vi.fn();
    await expect(run(EMPTY, '   ', askModel)).rejects.toBeInstanceOf(InvalidMessageTextError);
    expect(askModel).not.toHaveBeenCalled();
  });
});

describe('replyInConversation: memory steps (FR-17, FR-18, FR-20)', () => {
  it('folds the 5 oldest pairs with the previous summary before answering', async () => {
    const askModel = fakeModel({ summaries: [{ summary: 'New summary.' }] });

    const result = await run({ summary: 'Old summary.', window: pairs(10) }, 'q11', askModel);

    const [fold, reply] = askModel.mock.calls.map(([request]) => request);
    expect(fold.kind).toBe('fold');
    expect(fold.messages[0].content).toBe('SUMMARIZE');
    expect(JSON.parse(fold.messages[1].content)).toMatchObject({
      previous_summary: 'Old summary.',
      conversation: pairs(5).map(({ text, reply: answer }) => ({
        visitor: text,
        assistant: answer,
      })),
    });
    expect(reply.kind).toBe('reply');
    expect(result.step).toBe('fold');
    expect(result.summary).toBe('New summary.');
    expect(result.window.map(({ text }) => text)).toEqual(['q6', 'q7', 'q8', 'q9', 'q10', 'q11']);
    expect(result.summaryTokens).toBe(summaryBlockTokens('New summary.'));
  });

  it('compacts the whole window when the prompt exceeds the budget', async () => {
    const askModel = fakeModel({ summaries: [{ summary: 'Compact.' }] });
    const window = pairs(4, 2100);

    const result = await run({ summary: '', window }, 'next', askModel);

    const [compaction] = askModel.mock.calls.map(([request]) => request);
    expect(compaction.kind).toBe('compact');
    expect(compaction.messages[0].content).toBe('COMPACT');
    expect(JSON.parse(compaction.messages[1].content).conversation).toHaveLength(4);
    expect(result).toMatchObject({ step: 'compact', summary: 'Compact.' });
    expect(result.window).toEqual([{ text: 'next', reply: 'Fine', tokens: 4 + 5 + 16 + 5 }]);
    expect(result.promptTokens).toBeLessThanOrEqual(POLICY.promptBudgetTokens);
  });

  it('cuts a summary longer than the limit at a token boundary (FR-48)', async () => {
    const policy = { ...POLICY, summaryLengthTokens: 10 };
    const askModel = fakeModel({ summaries: [{ summary: 'A very long summary text' }] });

    const result = await run({ summary: '', window: pairs(10) }, 'q', askModel, { policy });

    expect(result.summary).toBe('A very lon');
  });

  it('does not ask for the reply when the fold fails, and reports the step', async () => {
    const askModel = fakeModel({ summaries: [{ ok: false, reason: 'error' }] });

    const failure = await run({ summary: '', window: pairs(10) }, 'q11', askModel).catch((e) => e);

    expect(failure).toBeInstanceOf(ModelUnavailableError);
    expect(failure.kind).toBe('fold');
    expect(askModel.mock.calls.every(([request]) => request.kind === 'fold')).toBe(true);
  });

  it('retries a fold that is not by the schema once, then gives up', async () => {
    const askModel = fakeModel({ summaries: ['not json'] });

    const failure = await run({ summary: '', window: pairs(10) }, 'q11', askModel).catch((e) => e);

    expect(failure).toBeInstanceOf(ModelBadOutputError);
    expect(failure.kind).toBe('fold');
    expect(askModel).toHaveBeenCalledTimes(2);
  });
});

describe('replyInConversation: tokens (FR-46, FR-47)', () => {
  it('counts pairs and the summary saved before stage 5 once, without extra model calls', async () => {
    const askModel = fakeModel();
    const old = { summary: 'Ann', window: [{ text: 'Hi', reply: 'Hello' }] };

    const result = await run(old, 'Next', askModel);

    expect(askModel).toHaveBeenCalledOnce();
    expect(result.window[0]).toEqual({ ...old.window[0], tokens: 2 + 5 + 17 + 5 });
    expect(result.summaryTokens).toBe(summaryBlockTokens('Ann'));
  });

  it('uses stored token counts instead of recounting old pairs', async () => {
    const count = vi.fn((text) => text.length);
    const tokenizer = { ...TOKENIZER, count };

    await run({ summary: '', summaryTokens: 0, window: pairs(3) }, 'Next', fakeModel(), {
      tokenizer,
    });

    expect(count.mock.calls.map(([text]) => text)).not.toContain('q1');
  });
});

describe('replyInConversation: estimated counts are not saved (AUD-2026-004, FR-53)', () => {
  it('saves pairs counted with the estimate without a count, keeps exact stored counts', async () => {
    const estimate = { ...TOKENIZER, exact: false };
    const old = {
      summary: 'Ann',
      window: [{ text: 'Hi', reply: 'Hello' }, ...pairs(1)],
    };

    const result = await run(old, 'Next', fakeModel(), { tokenizer: estimate });

    expect(result.window).toEqual([
      { text: 'Hi', reply: 'Hello' },
      ...pairs(1),
      { text: 'Next', reply: 'Fine' },
    ]);
    expect(result.summaryTokens).toBeUndefined();
  });
});

describe('replyInConversation: token accuracy (FR-73, FR-74, ADR-0009)', () => {
  it('takes the model input tokens of the accepted reply call, not of the fold or retries', async () => {
    const askModel = vi.fn(async ({ kind }) => {
      if (kind === 'fold') {
        return { ok: true, output: { summary: 'S.' }, usage: { prompt_tokens: 900 } };
      }
      const calls = askModel.mock.calls.filter(([request]) => request.kind === 'reply').length;
      return calls === 1
        ? { ok: true, output: 'plain text', usage: { prompt_tokens: 777 } }
        : { ok: true, output: { reply: 'Fine' }, usage: { prompt_tokens: 400 } };
    });

    const result = await run({ summary: '', window: pairs(10) }, 'Next?', askModel);

    expect(result.step).toBe('fold');
    expect(result.attempts).toBe(2);
    expect(result.replyInputTokens).toBe(400);
    expect(result.usage.inputTokens).toBe(900 + 777 + 400);
  });

  it('leaves the model input tokens undefined when the model sends no usage', async () => {
    const askModel = vi.fn(async () => ({ ok: true, output: { reply: 'Fine' } }));

    const result = await run(EMPTY, 'Hello', askModel);

    expect(result.replyInputTokens).toBeUndefined();
  });

  it('estimates the same reply prompt as UTF-8 bytes / 1.5 with the template overheads', async () => {
    const askModel = fakeModel();

    const result = await run(EMPTY, 'Привет', askModel);

    // SYSTEM: 6 байт → 4; «Привет»: 12 байт → 8; накладные 5 на промпт и по 5 на сообщение.
    expect(result.roughTokens).toBe(5 + (4 + 5) + (8 + 5));
  });
});
