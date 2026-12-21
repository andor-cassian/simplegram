// Сценарий ответа с долговременной памятью (этап 6, ADR-0008): блок «Из памяти»; с этапа 9 —
// блок закреплённых фактов (ADR-0011). Поиск подменяется функцией recall без SQLite.

import { describe, expect, it, vi } from 'vitest';
import { MEMORY_POLICY } from '../domain/memory-policy.js';
import { CONTEXT_WRAPPER_TOKENS, TOKEN_OVERHEAD } from '../domain/conversation-context.js';
import { replyInConversation } from './reply-in-conversation.js';

const PROMPTS = {
  system: 'SYSTEM',
  summarize: 'SUMMARIZE',
  compact: 'COMPACT',
  extract: 'EXTRACT',
};
const USAGE = { prompt_tokens: 10, completion_tokens: 4 };
const TOKENIZER = { count: (text) => text.length, truncate: (text, max) => text.slice(0, max) };
const POLICY = { ...MEMORY_POLICY, windowMaxTokens: 900, windowAfterFoldTokens: 500 };
const BLOCK_OVERHEAD = CONTEXT_WRAPPER_TOKENS + 2 * TOKEN_OVERHEAD.message;

function fakeModel({ summaries = [{ summary: 'Short summary.' }] } = {}) {
  const queue = [...summaries];
  return vi.fn(async ({ kind }) => ({
    ok: true,
    output: kind === 'reply' ? { reply: 'Fine' } : queue.length > 1 ? queue.shift() : queue[0],
    usage: USAGE,
  }));
}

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

const replyMessages = (askModel) =>
  askModel.mock.calls.map(([call]) => call).find(({ kind }) => kind === 'reply').messages;
const recallMessage = (askModel) =>
  replyMessages(askModel).find(({ content }) => content.startsWith('<recalled>'));

describe('replyInConversation: pinned facts block (FR-93, FR-94, FR-101)', () => {
  // Действующие факты от новых к старым, tokens — строка «- текст» (FACT_LINE_TOKENS).
  const fact = (id, text) => ({ id, kind: 'visitor', text, tokens: text.length + 2 });
  const FACTS = [fact(2, 'Lives in Oslo.'), fact(1, 'Name is Ann.')];

  it('puts the facts oldest first into the block before the window', async () => {
    const askModel = fakeModel();

    const result = await run({ summary: '', window: pairs(2), facts: FACTS }, 'q3', askModel);

    const messages = replyMessages(askModel);
    expect(messages[1].content).toBe(
      '<pinned_facts>\n- Name is Ann.\n- Lives in Oslo.\n</pinned_facts>',
    );
    expect(messages[2]).toEqual({ role: 'assistant', content: 'Noted.' });
    expect(result).toMatchObject({ pinnedFacts: 2, pinnedFactsTokens: expect.any(Number) });
    expect(result).not.toHaveProperty('facts');
  });

  it('counts the block in the prompt tokens and leaves it out at budget 0', async () => {
    const conversation = { summary: '', window: pairs(2), facts: FACTS };
    const withBlock = await run(conversation, 'q3', fakeModel());
    const askModel = fakeModel();
    const without = await run(conversation, 'q3', askModel, {
      policy: { ...POLICY, pinnedFactsTokens: 0 },
    });

    expect(withBlock.promptTokens - without.promptTokens).toBe(withBlock.pinnedFactsTokens);
    expect(without).toMatchObject({ pinnedFacts: 0, pinnedFactsTokens: 0 });
    expect(
      replyMessages(askModel).some(({ content }) => content.startsWith('<pinned_facts>')),
    ).toBe(false);
  });

  it('passes the block facts to the summary call, which returns only the summary', async () => {
    const askModel = fakeModel({
      summaries: [{ summary: 'Folded.', facts: [{ kind: 'detail', text: 'x' }] }],
    });

    const result = await run({ summary: '', window: pairs(10), facts: FACTS }, 'q11', askModel);

    expect(result.step).toBe('fold');
    expect(result.summary).toBe('Folded.');
    const fold = askModel.mock.calls.map(([call]) => call).find(({ kind }) => kind === 'fold');
    expect(JSON.parse(fold.messages[1].content).pinned_facts).toEqual([
      'Name is Ann.',
      'Lives in Oslo.',
    ]);
    expect(result).not.toHaveProperty('facts');
  });

  it('does not recall facts that are already in the block (FR-95)', async () => {
    const recall = vi.fn(async () => [
      { source: 'fact', id: 1, text: 'Name is Ann.', tokens: 14 },
      { source: 'fact', id: 7, text: 'Old project Borei.', tokens: 20 },
    ]);
    const askModel = fakeModel();

    const result = await run(
      { summary: '', window: pairs(2), facts: FACTS },
      'What is the name of the project?',
      askModel,
      { recall },
    );

    expect(result.recall.hits).toEqual({ facts: 1, pairs: 0 });
    expect(recallMessage(askModel).content).toContain('Old project Borei.');
    expect(recallMessage(askModel).content).not.toContain('Name is Ann.');
  });
});

describe('replyInConversation: recall block (FR-61…FR-65)', () => {
  const found = [
    { source: 'fact', text: 'Проект называется Борей.', tokens: 26 },
    { source: 'pair', text: 'Мой проект называется Борей', reply: 'Красиво.', tokens: 60 },
  ];

  it('searches by question terms outside the window and adds the block', async () => {
    const recall = vi.fn(async () => found);
    const askModel = fakeModel();

    const result = await run(
      { summary: '', window: pairs(2) },
      'Как называется мой проект?',
      askModel,
      {
        recall,
      },
    );

    expect(recall).toHaveBeenCalledWith(['назыв', 'проек'], { windowSize: 2 });
    expect(recallMessage(askModel).content).toContain('Visitor: Мой проект называется Борей');
    expect(result.recall).toEqual({
      hits: { facts: 1, pairs: 1 },
      tokens: BLOCK_OVERHEAD + 26 + 60,
      skipped: undefined,
      failed: undefined,
    });
  });

  it('counts the block in the prompt tokens', async () => {
    const question = 'Как называется мой проект?';
    const without = await run({ summary: '', window: pairs(2) }, question, fakeModel());
    const withRecall = await run({ summary: '', window: pairs(2) }, question, fakeModel(), {
      recall: async () => found,
    });

    expect(withRecall.promptTokens - without.promptTokens).toBe(BLOCK_OVERHEAD + 26 + 60);
  });

  it('searches after a fold, with the window that is left', async () => {
    const recall = vi.fn(async () => []);

    await run({ summary: '', window: pairs(10) }, 'Как называется мой проект?', fakeModel(), {
      recall,
    });

    expect(recall).toHaveBeenCalledWith(expect.any(Array), { windowSize: 5 });
  });

  it('does not search when recall is 0 or the question has no terms', async () => {
    const recall = vi.fn(async () => found);
    const disabled = await run({ summary: '', window: [] }, 'проект Борей', fakeModel(), {
      recall,
      policy: { ...POLICY, recallTokens: 0 },
    });
    const noTerms = await run({ summary: '', window: [] }, 'ок, спасибо', fakeModel(), { recall });

    expect(recall).not.toHaveBeenCalled();
    expect(disabled.recall.skipped).toBe('disabled');
    expect(noTerms.recall.skipped).toBe('no_terms');
  });

  it('fits the block into what is left of the prompt budget', async () => {
    // Бюджет почти исчерпан окном: остаётся меньше, чем нужно даже для факта.
    const policy = { ...POLICY, promptBudgetTokens: 2000, windowMaxTokens: 1950 };
    const askModel = fakeModel();

    const result = await run({ summary: '', window: pairs(1, 1940) }, 'проект Борей', askModel, {
      recall: async () => found,
      policy,
    });

    expect(recallMessage(askModel)).toBeUndefined();
    expect(result.recall).toMatchObject({ tokens: 0, skipped: 'no_budget' });
    expect(result.promptTokens).toBeLessThanOrEqual(policy.promptBudgetTokens);
  });

  it('answers without the block when the search fails (FR-64)', async () => {
    const askModel = fakeModel();

    const result = await run({ summary: '', window: [] }, 'проект Борей', askModel, {
      recall: async () => {
        throw new TypeError('no such module: fts5');
      },
    });

    expect(result.reply).toBe('Fine');
    expect(recallMessage(askModel)).toBeUndefined();
    expect(result.recall).toMatchObject({ tokens: 0, failed: 'TypeError' });
  });
});
