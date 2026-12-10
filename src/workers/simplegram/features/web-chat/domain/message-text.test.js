import { describe, expect, it } from 'vitest';
import { sendMessageRequestSchema } from '../../../../../contracts/generated/simplegram.js';
import {
  InvalidMessageTextError,
  MAX_MESSAGE_LENGTH,
  assertValidMessageText,
  normalizeMessageText,
} from './message-text.js';
import { SETTINGS_BOUNDS } from '../../settings/domain/settings-rules.js';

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

describe('message length parameter (FR-21, FR-40)', () => {
  it('uses the limit passed from settings', () => {
    expect(() => assertValidMessageText('a'.repeat(1500), 1500)).not.toThrow();
    expect(() => assertValidMessageText('a'.repeat(501), 500)).toThrow(
      expect.objectContaining({ reason: 'too-long' }),
    );
  });

  // С этапа 4 действующий лимит задаётся в админке; контракт задаёт его верхнюю границу.
  it('the HTTP contract allows exactly the upper bound of the admin setting', () => {
    const { max } = SETTINGS_BOUNDS.maxMessageLength;
    const atLimit = { text: 'a'.repeat(max) };
    const overLimit = { text: 'a'.repeat(max + 1) };
    expect(sendMessageRequestSchema.safeParse(atLimit).success).toBe(true);
    expect(sendMessageRequestSchema.safeParse(overLimit).success).toBe(false);
  });
});
