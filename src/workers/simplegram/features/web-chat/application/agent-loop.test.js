// Агентный цикл в сценарии ответа (FR-110…FR-117, ADR-0012). Модель и поиск подменяются.

import { describe, expect, it, vi } from 'vitest';
import {
  TOKEN_OVERHEAD,
  definitionsTokens,
  messageTokens,
  messagesTokens,
} from '../domain/conversation-context.js';
import { MEMORY_POLICY } from '../domain/memory-policy.js';
import { ANSWER_DEADLINE_MS, SEARCH_DEADLINE_MS } from './agent-loop.js';
import { ModelBadOutputError, ModelUnavailableError } from './model-errors.js';
import { replyInConversation } from './reply-in-conversation.js';

const PROMPTS = {
  system: 'SYSTEM',
  summarize: 'SUMMARIZE',
  compact: 'COMPACT',
  extract: 'EXTRACT',
};
const USAGE = { prompt_tokens: 10, completion_tokens: 4 };
const TOKENIZER = { count: (text) => text.length, truncate: (text, max) => text.slice(0, max) };
const POLICY = { ...MEMORY_POLICY, historySearches: 2, recallTokens: 500 };
const BLUEBIRD = {
  source: 'pair',
  seq: 2,
  text: 'My project is called Bluebird',
  reply: 'Nice name!',
  tokens: 60,
  createdAt: '2026-12-20T10:15:42.000Z',
};

// Модель отвечает по очереди outputs; последний повторяется.
function scriptedModel(outputs) {
  const queue = [...outputs];
  return vi.fn(async () => {
    const next = queue.length > 1 ? queue.shift() : queue[0];
    return typeof next === 'function' ? next() : { ok: true, ...answerOf(next), usage: USAGE };
  });
}

const run = (askModel, { memory, ...extra } = {}) =>
  replyInConversation(
    // Есть пары вне окна, поэтому инструмент доступен (FR-133).
    memory ?? { summary: '', window: [], hasOlderPairs: true, facts: extra.facts ?? [] },
    'What was my project?',
    {
      askModel,
      tokenizer: TOKENIZER,
      prompts: PROMPTS,
      attempts: 2,
      policy: POLICY,
      searchHistory: vi.fn(async () => [BLUEBIRD]),
      toolDefinitions: { search_history: 'DEFINITION' },
      toolRules: { search_history: 'TOOL' },
      finalPrompt: 'FINAL',
      ...extra,
    },
  );

const call = (askModel, index) => askModel.mock.calls[index][0];
const lastResult = (request) => request.messages.at(-1).content;
const search = (query) => ({ toolCalls: [{ name: 'search_history', arguments: { query } }] });
const answerOf = (step) => (step.toolCalls ? { output: null, ...step } : { output: step });
const hasTool = (request) => request.tools !== undefined;

describe('agent loop: search and answer (AC-122, AC-123)', () => {
  it('runs the search the model asks for and answers on the next step', async () => {
    const searchHistory = vi.fn(async () => [BLUEBIRD]);
    const askModel = scriptedModel([search('project name'), { reply: 'Bluebird.' }]);

    const result = await run(askModel, { searchHistory });

    expect(result.reply).toBe('Bluebird.');
    expect(searchHistory).toHaveBeenCalledWith(['proje', 'name'], { windowSize: 0 });
    expect(call(askModel, 0)).toMatchObject({ kind: 'reply', tools: ['DEFINITION'] });
    expect(call(askModel, 0).messages[0].content).toBe('SYSTEM\n\nTOOL');
    const second = call(askModel, 1).messages;
    const [{ id, function: request }] = second.at(-2).tool_calls;
    expect(request).toEqual({ name: 'search_history', arguments: '{"query":"project name"}' });
    expect(second.at(-1)).toMatchObject({ role: 'tool', tool_call_id: id });
    expect(lastResult(call(askModel, 1))).toContain('#2 · 2026-12-20 10:15 UTC');
    expect(result.agent).toMatchObject({
      agentSteps: 2,
      toolCalls: 1,
      toolHits: { facts: 0, pairs: 1 },
      stepsExhausted: false,
    });
    expect(result.agent.toolTokens).toBeGreaterThan(0);
    expect(result.toolCalls).toEqual([
      expect.objectContaining({ step: 1, terms: 2, hits: 1, outcome: 'ok' }),
    ]);
  });

  it('answers in one call without a search when the model replies at once', async () => {
    const searchHistory = vi.fn();
    const askModel = scriptedModel(['Paris.']);

    const result = await run(askModel, { searchHistory });

    expect(askModel).toHaveBeenCalledOnce();
    expect(searchHistory).not.toHaveBeenCalled();
    expect(result.agent).toMatchObject({ agentSteps: 1, toolCalls: 0, stepsExhausted: false });
  });

  it('recognises a call written as JSON text and never shows it (AC-124)', async () => {
    const askModel = scriptedModel([
      '{"name": "search_history", "parameters": {"query": "Bluebird"}}',
      { reply: 'Bluebird.' },
    ]);

    const result = await run(askModel);

    expect(result.reply).toBe('Bluebird.');
    expect(result.agent.toolCalls).toBe(1);
  });
});

describe('agent loop: earlier replies follow the form of the step (AC-194, FR-176)', () => {
  const memory = {
    summary: 'Ann has a project.',
    window: [{ text: 'Hi', reply: 'He said {"reply":"x"}', tokens: 30 }],
    hasOlderPairs: true,
    facts: [],
  };
  const PLAIN = '{"reply":"He said {\\"reply\\":\\"x\\"}"}';
  const TEXT = 'He said {"reply":"x"}';
  const assistants = (request) =>
    request.messages.filter(({ role }) => role === 'assistant').map(({ content }) => content);

  it('AC-194 shows earlier replies as plain text on the step with the tool, as JSON on the last one', async () => {
    const askModel = scriptedModel([search('project'), { reply: 'Bluebird.' }]);

    await run(askModel, { memory, policy: { ...POLICY, historySearches: 1 } });

    expect(hasTool(call(askModel, 0))).toBe(true);
    expect(assistants(call(askModel, 0))).toEqual(['Noted.', TEXT]);
    expect(hasTool(call(askModel, 1))).toBe(false);
    expect(assistants(call(askModel, 1))).toEqual(['Noted.', PLAIN, '']);
  });

  it('AC-194 counts the prompt as it is sent, with the tool definitions (FR-43)', async () => {
    const askModel = scriptedModel(['Hi.']);
    const tokens = 'Hi{"reply":"Hello"}'.length + 2 * TOKEN_OVERHEAD.message;
    const window = [{ text: 'Hi', reply: 'Hello', tokens }];

    const result = await run(askModel, { memory: { ...memory, window } });

    const { messages } = call(askModel, 0);
    const definitions = definitionsTokens(TOKENIZER.count, ['DEFINITION']);
    expect(result.promptTokens).toBe(messagesTokens(TOKENIZER.count, messages) + definitions);
  });

  it('AC-194 keeps earlier replies as they are when the search is off', async () => {
    const askModel = scriptedModel([{ reply: 'Hi.' }]);

    await run(askModel, { memory, policy: { ...POLICY, historySearches: 0 } });

    expect(assistants(call(askModel, 0))).toEqual(['Noted.', PLAIN]);
  });
});

describe('agent loop: limits (AC-125, AC-133, FM-066)', () => {
  it('leaves the last call time to answer within 40 s (FR-114, FM-073)', async () => {
    const startedAt = Date.now() - 20_000;
    const askModel = scriptedModel([search('Bluebird'), { reply: 'Bluebird.' }]);

    await run(askModel, { startedAt, policy: { ...POLICY, historySearches: 1 } });

    const [tool, last] = [call(askModel, 0), call(askModel, 1)];
    expect(hasTool(tool)).toBe(true);
    // 40 − 20 − 5 (запас последнего вызова) = 15 с; «≈» — часы идут во время теста.
    expect(tool.timeoutMs).toBeLessThanOrEqual(ANSWER_DEADLINE_MS - 20_000 - 5_000);
    expect(tool.timeoutMs).toBeGreaterThan(14_000);
    expect(hasTool(last)).toBe(false);
    expect(last.timeoutMs).toBeGreaterThan(19_000);
  });

  it('stops after historySearches searches and asks for the answer without the tool', async () => {
    const askModel = vi.fn(async (request) => ({
      ok: true,
      ...answerOf(
        hasTool(request) ? search(`query ${askModel.mock.calls.length}`) : { reply: 'Done.' },
      ),
      usage: USAGE,
    }));

    const result = await run(askModel);

    expect(askModel).toHaveBeenCalledTimes(3);
    expect(hasTool(call(askModel, 2))).toBe(false);
    expect(call(askModel, 2).messages[0].content).toBe('SYSTEM\n\nFINAL');
    expect(result.reply).toBe('Done.');
    expect(result.agent).toMatchObject({ agentSteps: 3, toolCalls: 2, stepsExhausted: true });
  });

  it('does not search the same terms twice in one message', async () => {
    const searchHistory = vi.fn(async () => []);
    const askModel = scriptedModel([
      search('project name'),
      search('name project'),
      { reply: 'No.' },
    ]);

    const result = await run(askModel, { searchHistory });

    expect(searchHistory).toHaveBeenCalledOnce();
    expect(lastResult(call(askModel, 2))).toContain('Same query already searched.');
    expect(result.toolCalls.map(({ outcome }) => outcome)).toEqual(['ok', 'repeated']);
  });

  it('gives no tool after the search deadline', async () => {
    const searchHistory = vi.fn();
    const askModel = scriptedModel([{ reply: 'From what I see.' }]);

    const result = await run(askModel, {
      searchHistory,
      startedAt: Date.now() - SEARCH_DEADLINE_MS - 1,
    });

    expect(hasTool(call(askModel, 0))).toBe(false);
    expect(call(askModel, 0).messages[0].content).toBe('SYSTEM');
    expect(result.agent.stepsExhausted).toBe(true);
    expect(searchHistory).not.toHaveBeenCalled();
  });

  it('gives no tool when historySearches or recallTokens is 0 (FR-113, AC-134)', async () => {
    for (const policy of [
      { ...POLICY, historySearches: 0 },
      { ...POLICY, recallTokens: 0 },
    ]) {
      const askModel = scriptedModel([{ reply: 'Hi.' }]);
      const result = await run(askModel, { policy });
      expect(hasTool(call(askModel, 0))).toBe(false);
      expect(call(askModel, 0).messages[0].content).toBe('SYSTEM');
      expect(result.agent).toMatchObject({ agentSteps: 1, stepsExhausted: false });
    }
  });

  it('keeps no room for search results in the compression threshold when the tool is off', async () => {
    const on = await run(scriptedModel([{ reply: 'Hi.' }]));
    const off = await run(scriptedModel([{ reply: 'Hi.' }]), {
      policy: { ...POLICY, historySearches: 0 },
    });
    expect(on.promptFillPercent).toBeGreaterThan(off.promptFillPercent);
  });
});

describe('agent loop: search results (AC-126…AC-130)', () => {
  it('tells the model when the search fails, and goes on (AC-126)', async () => {
    const askModel = scriptedModel([search('project'), { reply: 'Sorry.' }]);

    const result = await run(askModel, {
      searchHistory: async () => {
        throw new TypeError('no such module: fts5');
      },
    });

    expect(result.reply).toBe('Sorry.');
    expect(lastResult(call(askModel, 1))).toContain('Search unavailable.');
    expect(result.toolCalls[0]).toMatchObject({ outcome: 'failed', errorName: 'TypeError' });
  });

  it('says "No matches." and "No search terms in query." (AC-127, FR-109)', async () => {
    const askModel = scriptedModel([search('project'), search('the and'), { reply: 'No.' }]);

    const result = await run(askModel, { searchHistory: async () => [] });

    expect(lastResult(call(askModel, 1))).toContain('No matches.');
    expect(lastResult(call(askModel, 2))).toContain('No search terms in query.');
    expect(result.toolCalls.map(({ outcome }) => outcome)).toEqual(['ok', 'no_terms']);
  });

  it('answers an unknown tool with "Invalid call" and counts the step (AC-128)', async () => {
    const searchHistory = vi.fn();
    const askModel = scriptedModel([
      { name: 'delete_history', parameters: {} },
      { reply: 'I can only search.' },
    ]);

    const result = await run(askModel, { searchHistory });

    expect(searchHistory).not.toHaveBeenCalled();
    expect(lastResult(call(askModel, 1))).toContain('Invalid call: unknown tool "delete_history"');
    expect(result.toolCalls[0].outcome).toBe('invalid');
  });

  it('keeps all results of the message within recallTokens and leaves out pinned facts (AC-130)', async () => {
    const pinnedFact = { id: 3, kind: 'detail', text: 'Pinned.', tokens: 7 };
    const hits = [
      { source: 'fact', id: 3, text: 'Pinned.', tokens: 7, firstPair: 0, createdAt: null },
      ...Array.from({ length: 6 }, (_, index) => ({ ...BLUEBIRD, seq: index, tokens: 90 })),
    ];
    const askModel = scriptedModel([search('project'), search('bluebird'), { reply: 'Ok.' }]);

    const result = await run(askModel, {
      searchHistory: async () => hits,
      policy: { ...POLICY, recallTokens: 300 },
      facts: [pinnedFact],
    });

    // Шаги цикла — сообщения после вопроса в последнем вызове.
    const { messages } = call(askModel, askModel.mock.calls.length - 1);
    const stepMessages = messages.slice(
      messages.findIndex(({ content }) => content === 'What was my project?') + 1,
    );
    const used = stepMessages.reduce(
      (total, message) => total + messageTokens(TOKENIZER.count, message),
      0,
    );
    expect(used).toBeLessThanOrEqual(300);
    expect(result.agent.toolTokens).toBe(used);
    expect(stepMessages.map(({ content }) => content).join('')).not.toContain('Pinned.');
  });
});

describe('agent loop: model failures (AC-140, FR-111)', () => {
  it('fails the message when the model is unavailable on the second step', async () => {
    const askModel = scriptedModel([search('project'), () => ({ ok: false, reason: 'error' })]);
    await expect(run(askModel)).rejects.toBeInstanceOf(ModelUnavailableError);
  });

  it('retries a tool request on the last step and fails after the second one', async () => {
    const askModel = scriptedModel([
      { reply: '{"name": "search_history", "arguments": {"query": "x"}}' },
    ]);
    await expect(
      run(askModel, { policy: { ...POLICY, historySearches: 0 } }),
    ).rejects.toBeInstanceOf(ModelBadOutputError);
    expect(askModel).toHaveBeenCalledTimes(2);
  });
});
