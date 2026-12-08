import { describe, expect, it, vi } from 'vitest';
import { InvalidMessageTextError } from '../domain/message-text.js';
import { ModelBadOutputError } from './model-errors.js';
import { replyToMessage } from './reply-to-message.js';

const answer = (output, usage = { prompt_tokens: 10, completion_tokens: 4 }) => ({ output, usage });

function modelReturning(...outputs) {
  const queue = [...outputs];
  return vi.fn(async () => answer(queue.shift()));
}

describe('replyToMessage', () => {
  it('passes the trimmed text to the model and returns its trimmed reply', async () => {
    const askModel = modelReturning({ reply: '  Hi there \n' });

    const result = await replyToMessage('  Hello  ', { askModel, attempts: 2 });

    expect(askModel).toHaveBeenCalledWith('Hello');
    expect(result).toEqual({
      reply: 'Hi there',
      textLength: 5,
      attempts: 1,
      usage: { inputTokens: 10, outputTokens: 4 },
    });
  });

  it('accepts structured output that arrives as a JSON string', async () => {
    const askModel = modelReturning('{"reply":"From a string"}');

    const result = await replyToMessage('Hello', { askModel, attempts: 2 });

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
    const askModel = modelReturning(badOutput, { reply: 'Fixed' });

    const result = await replyToMessage('Hello', { askModel, attempts: 2 });

    expect(result).toMatchObject({ reply: 'Fixed', attempts: 2 });
    expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 8 });
  });

  it('throws ModelBadOutputError when every attempt is invalid', async () => {
    const askModel = modelReturning('nope', 'still nope');

    const failure = await replyToMessage('Hello', { askModel, attempts: 2 }).catch((e) => e);

    expect(failure).toBeInstanceOf(ModelBadOutputError);
    expect(failure.attempts).toBe(2);
    expect(failure.usage).toEqual({ inputTokens: 20, outputTokens: 8 });
    expect(askModel).toHaveBeenCalledTimes(2);
  });

  it('rejects invalid text before calling the model', async () => {
    const askModel = vi.fn();

    await expect(replyToMessage('   ', { askModel, attempts: 2 })).rejects.toBeInstanceOf(
      InvalidMessageTextError,
    );
    expect(askModel).not.toHaveBeenCalled();
  });
});
