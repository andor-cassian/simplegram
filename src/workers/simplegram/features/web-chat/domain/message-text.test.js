import { describe, expect, it } from 'vitest';
import {
  InvalidMessageTextError,
  MAX_MESSAGE_LENGTH,
  assertValidMessageText,
  normalizeMessageText,
} from './message-text.js';

describe('message text rules', () => {
  it('trims spaces and line breaks at the edges only', () => {
    expect(normalizeMessageText('  line 1\nline 2 \n')).toBe('line 1\nline 2');
  });

  it('accepts 1 and 1000 characters', () => {
    expect(() => assertValidMessageText('a')).not.toThrow();
    expect(() => assertValidMessageText('a'.repeat(MAX_MESSAGE_LENGTH))).not.toThrow();
  });

  it('rejects empty text', () => {
    expect(() => assertValidMessageText('')).toThrow(InvalidMessageTextError);
  });

  it('rejects 1001 characters', () => {
    expect(() => assertValidMessageText('a'.repeat(MAX_MESSAGE_LENGTH + 1))).toThrow(
      expect.objectContaining({ reason: 'too-long' }),
    );
  });
});
