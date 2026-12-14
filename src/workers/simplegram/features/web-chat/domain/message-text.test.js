import { describe, expect, it } from 'vitest';
import { sendMessageRequestSchema } from '../../../../../contracts/generated/simplegram.js';
import {
  InvalidMessageTextError,
  MAX_MESSAGE_LENGTH,
  assertValidMessageText,
  normalizeMessageText,
} from './message-text.js';
import { pageMessageLength } from './memory-policy.js';

describe('message text rules', () => {
  it('trims spaces and line breaks at the edges only', () => {
    expect(normalizeMessageText('  line 1\nline 2 \n')).toBe('line 1\nline 2');
  });

  it('accepts 1 and 2000 characters', () => {
    expect(() => assertValidMessageText('a')).not.toThrow();
    expect(() => assertValidMessageText('a'.repeat(MAX_MESSAGE_LENGTH))).not.toThrow();
  });

  it('rejects empty text', () => {
    expect(() => assertValidMessageText('')).toThrow(InvalidMessageTextError);
  });

  it('rejects 2001 characters', () => {
    expect(() => assertValidMessageText('a'.repeat(MAX_MESSAGE_LENGTH + 1))).toThrow(
      expect.objectContaining({ reason: 'too-long' }),
    );
  });
});

describe('message length parameter (FR-21, FR-40)', () => {
  it('uses the limit passed from settings', () => {
    expect(() => assertValidMessageText('a'.repeat(1500), 1500)).not.toThrow();
    expect(() => assertValidMessageText('a'.repeat(501), 500)).toThrow(
      expect.objectContaining({ reason: 'too-long' }),
    );
  });

  // С этапа 5 лимит — в токенах; контракт задаёт предел в символах, не меньше лимита страницы.
  it('the HTTP contract allows exactly MAX_MESSAGE_LENGTH, above the largest page limit', () => {
    expect(pageMessageLength({ maxMessageTokens: 600 })).toBeLessThanOrEqual(MAX_MESSAGE_LENGTH);
    const atLimit = { text: 'a'.repeat(MAX_MESSAGE_LENGTH) };
    const overLimit = { text: 'a'.repeat(MAX_MESSAGE_LENGTH + 1) };
    expect(sendMessageRequestSchema.safeParse(atLimit).success).toBe(true);
    expect(sendMessageRequestSchema.safeParse(overLimit).success).toBe(false);
  });
});
