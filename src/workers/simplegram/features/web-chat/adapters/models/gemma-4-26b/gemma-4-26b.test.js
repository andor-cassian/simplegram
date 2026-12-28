import { describe, expect, it } from 'vitest';
import { GEMMA_4_26B } from './gemma-4-26b.js';

const REQUEST = { kind: 'reply', messages: [{ role: 'user', content: 'Hi' }] };

describe('gemma-4-26b adapter', () => {
  it('turns reasoning off and leaves room for it', () => {
    const input = GEMMA_4_26B.buildInput(REQUEST, { maxTokens: 400, temperature: 0.3 });

    expect(input).toMatchObject({
      chat_template_kwargs: { enable_thinking: false },
      max_tokens: 800,
      temperature: 0.3,
    });
  });

  it('returns output, tool calls and usage only, without reasoning (FR-153)', () => {
    const message = { content: 'Hi', reasoning: 'secret', tool_calls: [{ id: 'call_1' }] };

    const result = GEMMA_4_26B.readResult({ choices: [{ message }], usage: { prompt_tokens: 5 } });

    expect(result).toEqual({
      output: 'Hi',
      toolCalls: [{ id: 'call_1' }],
      usage: { prompt_tokens: 5 },
    });
  });

  it.each([undefined, {}, { choices: [] }])('does not throw on an unexpected result: %j', (raw) => {
    expect(GEMMA_4_26B.readResult(raw).output).toBeUndefined();
  });
});
