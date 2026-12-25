// Сценарий сжатия памяти в фоне (FR-19, FR-48, FR-101, FR-127, FR-128, ADR-0013). Модель подменяется.

import { describe, expect, it, vi } from 'vitest';
import { MEMORY_POLICY } from '../domain/memory-policy.js';
import { compressMemory } from './compress-memory.js';

// Токенизатор для тестов: токен — символ.
const TOKENIZER = { count: (text) => text.length, truncate: (text, max) => text.slice(0, max) };
const POLICY = { ...MEMORY_POLICY, windowMaxTokens: 900, windowAfterFoldTokens: 500 };
const PROMPTS = { summarize: 'SUMMARIZE', compact: 'COMPACT' };

const pairs = (count, tokens = 100) =>
  Array.from({ length: count }, (_, index) => ({
    text: `q${index + 1}`,
    reply: `a${index + 1}`,
    tokens,
  }));

const model = (...outputs) => {
  const queue = [...outputs];
  return vi.fn(async () => {
    const output = queue.length > 1 ? queue.shift() : queue[0];
    return output?.ok === false ? output : { ok: true, output };
  });
};

const run = (input, askModel, extra = {}) =>
  compressMemory(
    { step: 'fold', summary: '', pairs: pairs(10), facts: [], ...input },
    { askModel, attempts: 2, policy: POLICY, prompts: PROMPTS, tokenizer: TOKENIZER, ...extra },
  );

const sentTo = (askModel) => {
  const [{ kind, messages }] = askModel.mock.calls[0];
  return { kind, prompt: messages[0].content, data: JSON.parse(messages[1].content) };
};

describe('compressMemory', () => {
  it('folds the oldest pairs together with the previous summary', async () => {
    const askModel = model({ summary: ' New summary. ' });

    const result = await run({ summary: 'Old summary.' }, askModel);

    expect(result).toMatchObject({ status: 'ok', summary: 'New summary.', folded: 5 });
    expect(result.summaryTokens).toBeGreaterThan('New summary.'.length);
    const { kind, prompt, data } = sentTo(askModel);
    expect([kind, prompt]).toEqual(['fold', 'SUMMARIZE']);
    expect(data.previous_summary).toBe('Old summary.');
    expect(data.conversation.map(({ visitor }) => visitor)).toEqual(['q1', 'q2', 'q3', 'q4', 'q5']);
  });

  it('compacts all given pairs with its own prompt', async () => {
    const askModel = model({ summary: 'Compact.' });

    const result = await run({ step: 'compact', pairs: pairs(4, 2100) }, askModel);

    expect(result).toMatchObject({ status: 'ok', folded: 4 });
    expect(sentTo(askModel)).toMatchObject({ kind: 'compact', prompt: 'COMPACT' });
  });

  it('passes the pinned facts, ignores extra fields of the answer (FR-101)', async () => {
    const askModel = model({ summary: 'S.', facts: [{ kind: 'detail', text: 'x' }] });
    const facts = [{ id: 1, kind: 'visitor', text: 'Name is Ann.', tokens: 14 }];

    const result = await run({ facts }, askModel);

    expect(sentTo(askModel).data.pinned_facts).toEqual(['Name is Ann.']);
    expect(result).not.toHaveProperty('facts');
  });

  it('cuts a long summary at a token boundary (FR-48)', async () => {
    const policy = { ...POLICY, summaryLengthTokens: 10 };
    const result = await run({}, model({ summary: 'A very long summary text' }), { policy });
    expect(result.summary).toBe('A very lon');
  });

  it('counts pairs saved without tokens and does not save an estimated count (FR-47, FR-53)', async () => {
    const old = pairs(10).map(({ text, reply }) => ({ text, reply: reply + 'x'.repeat(80) }));
    const tokenizer = { ...TOKENIZER, exact: false };

    const result = await run({ pairs: old }, model({ summary: 'S.' }), { tokenizer });

    expect(result.folded).toBeGreaterThan(0);
    expect(result.summaryTokens).toBeUndefined();
  });

  it('does not call the model when there is nothing to fold', async () => {
    const askModel = model({ summary: 'S.' });
    expect(await run({ pairs: pairs(1) }, askModel)).toEqual({ status: 'skipped' });
    expect(askModel).not.toHaveBeenCalled();
  });

  it.each([
    ['a timeout once, without a retry', { ok: false, reason: 'timeout' }, 'timeout', 1],
    ['a bad answer after one retry', 'not json', 'bad_output', 2],
    ['an empty summary after one retry', { summary: '  ' }, 'bad_output', 2],
  ])('returns the failure as data: %s', async (_name, output, reason, calls) => {
    const askModel = model(output);
    expect(await run({}, askModel)).toEqual({ status: 'failed', reason });
    expect(askModel).toHaveBeenCalledTimes(calls);
  });
});
