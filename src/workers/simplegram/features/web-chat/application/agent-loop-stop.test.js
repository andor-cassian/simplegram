// Причины остановки цикла и бюджет токенов (FR-224…FR-226). Модель и поиск подменяются.

import { describe, expect, it, vi } from 'vitest';
import { SEARCH_DEADLINE_MS, answerWithTools } from './agent-loop.js';

const USAGE = { prompt_tokens: 10, completion_tokens: 4 };
const search = (query) => ({ action: 'search_history', query });

// Модель отвечает по очереди outputs; последний повторяется.
function scriptedModel(outputs) {
  const queue = [...outputs];
  return vi.fn(async () => {
    const next = queue.length > 1 ? queue.shift() : queue[0];
    return typeof next === 'function' ? next() : { ok: true, output: next, usage: USAGE };
  });
}

const run = (askModel, { system = 'SYSTEM', ...extra }) =>
  answerWithTools(
    [
      { role: 'system', content: system },
      { role: 'user', content: 'What was my project?' },
    ],
    { windowSize: 0, excludeFactIds: new Set() },
    {
      askModel,
      attempts: 2,
      tokenizer: { count: (text) => text.length },
      searchHistory: async () => [],
      toolPrompt: 'TOOL',
      finalPrompt: 'FINAL',
      ...extra,
    },
    { inputTokens: 0, outputTokens: 0 },
  );

describe('agent loop: stop reasons and the token budget (FR-224…FR-226)', () => {
  const NINE = { historySearches: 9, recallTokens: 1000, replyMaxTokens: 400 };
  const spent = (output, promptTokens) => () => ({
    ok: true,
    output,
    usage: { prompt_tokens: promptTokens, completion_tokens: 0 },
  });
  const withTool = (askModel) => askModel.mock.calls.map(([request]) => request.withTool);

  it.each([
    [{ historySearches: 1 }, {}, 'searches'],
    [{}, { startedAt: Date.now() - SEARCH_DEADLINE_MS - 1 }, 'deadline'],
    [{ recallTokens: 30 }, {}, 'result_budget'],
  ])('names the reason: %o %o → %s', async (policy, extra, stopReason) => {
    const askModel = vi.fn(async (request) => ({
      ok: true,
      output: request.withTool ? search('apple') : { reply: 'Done.' },
      usage: USAGE,
    }));

    const result = await run(askModel, { policy: { ...NINE, ...policy }, ...extra });

    expect(result.agent).toMatchObject({ stopReason, stepsExhausted: true });
  });

  it('reports reply when the tool is off', async () => {
    const result = await run(scriptedModel([{ reply: 'Hi.' }]), {
      policy: { ...NINE, historySearches: 0 },
    });

    expect(result.agent.stopReason).toBe('reply');
  });

  it('allows the first search at the largest prompt and reply (12 000 + 800)', async () => {
    const askModel = scriptedModel([spent(search('apple'), 12_000), { reply: 'Done.' }]);

    const result = await run(askModel, { policy: { ...NINE, replyMaxTokens: 800 } });

    expect(withTool(askModel)).toEqual([true, false]);
    expect(result.agent.stopReason).toBe('token_budget');
  });

  it('counts the tokens of a repeated call (FR-224)', async () => {
    const askModel = scriptedModel([
      spent('not a step', 9_000),
      spent(search('apple'), 9_000),
      { reply: 'Done.' },
    ]);

    const result = await run(askModel, { policy: NINE });

    expect(withTool(askModel)).toEqual([true, true, false]);
    expect(result.agent.stopReason).toBe('token_budget');
  });

  it('counts the prompt itself when the model reports no usage', async () => {
    const askModel = scriptedModel([
      () => ({ ok: true, output: search('apple') }),
      { reply: 'Done.' },
    ]);

    const result = await run(askModel, { policy: NINE, system: 'S'.repeat(16_000) });

    expect(withTool(askModel)).toEqual([true, false]);
    expect(result.agent.stopReason).toBe('token_budget');
  });
});
