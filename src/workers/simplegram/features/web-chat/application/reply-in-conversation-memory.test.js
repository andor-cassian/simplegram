// Сценарий ответа с блоком закреплённых фактов (этап 9, ADR-0011). Поиск search_history
// (этап 10) — в agent-loop.test.js.

import { describe, expect, it, vi } from 'vitest';
import { MEMORY_POLICY } from '../domain/memory-policy.js';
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
});
