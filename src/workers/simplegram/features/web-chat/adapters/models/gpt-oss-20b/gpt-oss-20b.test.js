import { describe, expect, it } from 'vitest';
import { GPT_OSS_20B } from './gpt-oss-20b.js';

const REQUEST = { kind: 'reply', messages: [{ role: 'user', content: 'Hi' }] };

describe('gpt-oss-20b adapter', () => {
  it('asks for low reasoning effort', () => {
    const input = GPT_OSS_20B.buildInput(REQUEST, { maxTokens: 400, temperature: 0.3 });

    expect(input).toMatchObject({ reasoning_effort: 'low', max_tokens: 800, temperature: 0.3 });
  });

  it('returns output and usage only, without reasoning (FR-153)', () => {
    const message = { content: '{"reply":"Hi"}', reasoning: 'secret' };

    const result = GPT_OSS_20B.readResult({ choices: [{ message }], usage: { prompt_tokens: 5 } });

    expect(result.output).toBe('{"reply":"Hi"}');
    expect(result.usage).toEqual({ prompt_tokens: 5 });
    expect(JSON.stringify(result)).not.toContain('secret');
  });

  it.each([undefined, {}, { choices: [] }])('does not throw on an unexpected result: %j', (raw) => {
    expect(GPT_OSS_20B.readResult(raw).output).toBeUndefined();
  });
});
