import { describe, expect, it, vi } from 'vitest';
import { InvalidMessageTextError } from '../domain/message-text.js';
import { MEMORY_POLICY } from '../domain/memory-policy.js';
import { ModelBadOutputError, ModelUnavailableError } from './model-errors.js';
import { replyInConversation } from './reply-in-conversation.js';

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

const pairs = (count, size = 2) =>
  Array.from({ length: count }, (_, index) => ({
    text: `q${index + 1}`.padEnd(size, '.'),
    reply: `a${index + 1}`.padEnd(size, '.'),
  }));

const run = (conversation, question, askModel, extra = {}) =>
  replyInConversation(conversation, question, {
    askModel,
    prompts: PROMPTS,
    attempts: 2,
    ...extra,
  });

describe('replyInConversation: reply', () => {
  it('sends the trimmed question and returns the new window with the pair', async () => {
    const askModel = fakeModel({ replies: [{ reply: '  Hi there \n' }] });

    const result = await run(EMPTY, '  Hello  ', askModel);

    expect(askModel).toHaveBeenCalledOnce();
    expect(askModel.mock.calls[0][0]).toEqual({
      kind: 'reply',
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
      window: [{ text: 'Hello', reply: 'Hi there' }],
    });
    expect(result.promptChars).toBe('SYSTEM'.length + 'Hello'.length);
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
  });

  it('compacts the whole window when the prompt exceeds the budget', async () => {
    const askModel = fakeModel({ summaries: [{ summary: 'Compact.' }] });
    const window = pairs(4, 1600);

    const result = await run({ summary: '', window }, 'next', askModel);

    const [compaction] = askModel.mock.calls.map(([request]) => request);
    expect(compaction.kind).toBe('compact');
    expect(compaction.messages[0].content).toBe('COMPACT');
    expect(JSON.parse(compaction.messages[1].content).conversation).toHaveLength(4);
    expect(result).toMatchObject({ step: 'compact', summary: 'Compact.' });
    expect(result.window).toEqual([{ text: 'next', reply: 'Fine' }]);
    expect(result.promptChars).toBeLessThanOrEqual(MEMORY_POLICY.promptBudgetChars);
  });

  it('cuts a summary longer than the limit', async () => {
    const policy = { ...MEMORY_POLICY, summaryMaxChars: 10 };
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
