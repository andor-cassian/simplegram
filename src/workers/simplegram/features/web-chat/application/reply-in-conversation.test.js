import { describe, expect, it, vi } from 'vitest';
import { InvalidMessageTextError } from '../domain/message-text.js';
import { MEMORY_POLICY } from '../domain/memory-policy.js';
import { ModelBadOutputError, ModelUnavailableError } from './model-errors.js';
import { replyInConversation } from './reply-in-conversation.js';

// Блок сводки в теге с «Noted.» (этап 9, FR-90): два сообщения по 5 токенов накладных; токен — символ.
const summaryBlockTokens = (summary) =>
  `<conversation_summary>\n${summary}\n</conversation_summary>`.length + 'Noted.'.length + 2 * 5;

const PROMPTS = { system: 'SYSTEM' };
const EMPTY = { summary: '', window: [] };
const USAGE = { prompt_tokens: 10, completion_tokens: 4 };
const ok = (output) => ({ ok: true, output, usage: USAGE });

// Заглушка модели: ответы по очереди, последний повторяется.
function fakeModel({ replies = [{ reply: 'Fine' }] } = {}) {
  const queue = [...replies];
  return vi.fn(async () => {
    const item = queue.length > 1 ? queue.shift() : queue[0];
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

describe('replyInConversation: memory step after the reply (FR-127, FR-129, FR-133)', () => {
  const kinds = (askModel) => askModel.mock.calls.map(([{ kind }]) => kind);
  const searchable = {
    searchHistory: async () => [],
    toolDefinitions: { search_history: 'DEFINITION' },
    toolRules: { search_history: 'TOOL' },
    finalPrompt: 'FINAL',
  };

  it('asks only for the reply, keeps the window and names the needed fold', async () => {
    const askModel = fakeModel();

    const result = await run({ summary: 'Old summary.', window: pairs(10) }, 'q11', askModel);

    expect(kinds(askModel)).toEqual(['reply']);
    expect(result).toMatchObject({ step: 'fold', summary: 'Old summary.', trimmedPairs: 0 });
    expect(result.window.map(({ text }) => text)).toEqual([
      ...pairs(10).map(({ text }) => text),
      'q11',
    ]);
  });

  it('puts only the newest fitting pairs into a prompt over the budget, stores them all', async () => {
    const askModel = fakeModel();

    const result = await run({ summary: '', window: pairs(4, 2100) }, 'next', askModel);

    const texts = askModel.mock.calls[0][0].messages.map(({ content }) => content);
    expect(texts).not.toContain('q1');
    expect(texts).toContain('q2');
    expect(result).toMatchObject({ step: 'compact', trimmedPairs: 1 });
    expect(result.window).toHaveLength(5);
    expect(result.promptTokens).toBeLessThanOrEqual(POLICY.promptBudgetTokens);
  });

  it('answers even when not a single pair fits', async () => {
    const askModel = fakeModel();

    const result = await run({ summary: '', window: pairs(1, 9000) }, 'next', askModel);

    expect(result).toMatchObject({ reply: 'Fine', trimmedPairs: 1 });
  });

  it('offers the tool and leaves room for its results once pairs are trimmed', async () => {
    const askModel = fakeModel();

    const result = await run({ summary: '', window: pairs(4, 1995) }, 'next', askModel, searchable);

    expect(askModel.mock.calls[0][0].tools).toEqual(['DEFINITION']);
    expect(result.trimmedPairs).toBe(1);
  });

  it.each([
    ['everything is in the prompt', {}, false],
    ['pairs were folded before', { hasOlderPairs: true }, true],
    [
      'a fact is not in the pinned block',
      { facts: [{ id: 1, kind: 'detail', text: 'x', tokens: 9000 }] },
      true,
    ],
  ])('when %s, the tool is offered: %#', async (_name, extra, offered) => {
    const askModel = fakeModel();

    await run({ summary: '', window: pairs(1), ...extra }, 'next', askModel, searchable);

    expect(askModel.mock.calls[0][0].tools !== undefined).toBe(offered);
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
  it('takes the model input tokens of the accepted reply call, not of retries', async () => {
    const askModel = vi.fn(async () => {
      return askModel.mock.calls.length === 1
        ? { ok: true, output: 'plain text', usage: { prompt_tokens: 777 } }
        : { ok: true, output: { reply: 'Fine' }, usage: { prompt_tokens: 400 } };
    });

    const result = await run({ summary: '', window: pairs(10) }, 'Next?', askModel);

    expect(result.attempts).toBe(2);
    expect(result.replyInputTokens).toBe(400);
    expect(result.usage.inputTokens).toBe(777 + 400);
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
