import { describe, expect, it, vi } from 'vitest';
import { EXTRACT_KIND, extractFacts } from './extract-facts.js';

const USAGE = { prompt_tokens: 120, completion_tokens: 15 };
const TOKENIZER = { count: (text) => text.length };
const PAIR = { text: 'I moved to Bergen, my name is Ann.', reply: 'Welcome to Bergen, Ann.' };
const ACTIVE = [{ id: 4, kind: 'visitor', text: 'Lives in Oslo.' }];

const run = (askModel, facts = ACTIVE) =>
  extractFacts({ facts, pair: PAIR }, { askModel, extractPrompt: 'EXTRACT', tokenizer: TOKENIZER });
const answering = (output) => vi.fn(async () => ({ ok: true, output, usage: USAGE }));

describe('extractFacts (FR-96…FR-100)', () => {
  it('asks the extraction call with the prompt, active facts and the last pair', async () => {
    const askModel = answering({ facts: [], outdated: [] });

    await run(askModel);

    const [[call]] = askModel.mock.calls;
    expect(call.kind).toBe(EXTRACT_KIND);
    expect(call.messages[0]).toEqual({ role: 'system', content: 'EXTRACT' });
    expect(JSON.parse(call.messages[1].content)).toMatchObject({
      facts: [{ number: 4, kind: 'visitor', text: 'Lives in Oslo.' }],
      visitor: PAIR.text,
    });
  });

  it('returns checked facts with line tokens, outdated numbers and usage', async () => {
    const output = {
      facts: [
        { kind: 'visitor', text: 'Name is Ann.' },
        { kind: 'visitor', text: 'Lives in Bergen.' },
        { kind: 'mood', text: 'Happy.' },
      ],
      outdated: [4, 8],
    };

    const result = await run(answering(JSON.stringify(output)));

    expect(result).toEqual({
      status: 'ok',
      facts: [
        { kind: 'visitor', text: 'Name is Ann.', norm: 'name is ann', tokens: 12 + 2 },
        { kind: 'visitor', text: 'Lives in Bergen.', norm: 'lives in bergen', tokens: 16 + 2 },
      ],
      outdated: [4],
      rejected: 1,
      usage: { inputTokens: 120, outputTokens: 15 },
    });
  });

  it('fails as bad_output when the answer is not the extraction shape', async () => {
    for (const output of ['not json', { facts: [] }, { facts: 'x', outdated: [] }, null]) {
      const result = await run(answering(output));
      expect(result).toMatchObject({ status: 'failed', reason: 'bad_output' });
    }
  });

  it('passes the model failure reason on, without throwing', async () => {
    const askModel = vi.fn(async () => ({ ok: false, reason: 'timeout' }));

    expect(await run(askModel)).toEqual({
      status: 'failed',
      reason: 'timeout',
      usage: { inputTokens: 0, outputTokens: 0 },
    });
  });
});
