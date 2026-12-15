// Сценарий ответа с долговременной памятью (этап 6, ADR-0008): факты из вызова сводки
// и блок «Из памяти». Поиск подменяется функцией recall без SQLite.

import { describe, expect, it, vi } from 'vitest';
import { MEMORY_POLICY } from '../domain/memory-policy.js';
import { RECALL_HEADER, RECALL_HEADER_TOKENS } from '../domain/memory-recall.js';
import { TOKEN_OVERHEAD } from '../domain/conversation-context.js';
import { replyInConversation } from './reply-in-conversation.js';

const PROMPTS = { system: 'SYSTEM', summarize: 'SUMMARIZE', compact: 'COMPACT' };
const USAGE = { prompt_tokens: 10, completion_tokens: 4 };
const TOKENIZER = { count: (text) => text.length, truncate: (text, max) => text.slice(0, max) };
const POLICY = { ...MEMORY_POLICY, windowMaxTokens: 900, windowAfterFoldTokens: 500 };
const BLOCK_OVERHEAD = RECALL_HEADER_TOKENS + TOKEN_OVERHEAD.message;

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
  replyMessages(askModel).find(({ content }) => content.startsWith(RECALL_HEADER));

describe('replyInConversation: facts from the summary call (FR-58, FR-59)', () => {
  it('returns valid facts with their tokens and how many pairs were folded', async () => {
    const askModel = fakeModel({
      summaries: [
        {
          summary: 'Folded.',
          facts: [
            { kind: 'detail', text: 'Проект называется Борей.' },
            { kind: 'mood', text: 'Unknown kind.' },
            { kind: 'detail', text: '' },
          ],
        },
      ],
    });

    const result = await run({ summary: '', window: pairs(10) }, 'q11', askModel);

    expect(result.step).toBe('fold');
    expect(result.foldedCount).toBe(5);
    expect(result.facts).toEqual([
      {
        kind: 'detail',
        text: 'Проект называется Борей.',
        norm: 'проект называется борей',
        tokens: 'Проект называется Борей.'.length + 2,
      },
    ]);
  });

  it('accepts a summary without facts', async () => {
    const result = await run({ summary: '', window: pairs(10) }, 'q11', fakeModel());

    expect(result.facts).toEqual([]);
    expect(result.summary).toBe('Short summary.');
  });

  it('has no facts and nothing folded when no summary call was needed', async () => {
    const result = await run({ summary: '', window: pairs(2) }, 'q3', fakeModel());

    expect(result).toMatchObject({ facts: [], foldedCount: 0 });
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
