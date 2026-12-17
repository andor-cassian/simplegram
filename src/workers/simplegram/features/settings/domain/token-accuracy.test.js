import { describe, expect, it } from 'vitest';
import {
  SAMPLES_KEPT,
  accuracySample,
  appendSample,
  isDrift,
  summarizeAccuracy,
} from './token-accuracy.js';

const result = {
  roughTokens: 1122,
  promptTokens: 360,
  replyInputTokens: 360,
  tokenizerExact: true,
};

describe('accuracySample (FR-76, FM-041)', () => {
  it('takes the three numbers of one reply prompt', () => {
    expect(accuracySample(result)).toEqual({ rough: 1122, tokenizer: 360, actual: 360 });
  });

  it('gives nothing without an exact count or without the model usage', () => {
    expect(accuracySample({ ...result, tokenizerExact: false })).toBeNull();
    expect(accuracySample({ ...result, replyInputTokens: undefined })).toBeNull();
    expect(accuracySample({ ...result, replyInputTokens: 0 })).toBeNull();
    expect(accuracySample({ ...result, promptTokens: undefined })).toBeNull();
  });
});

describe('isDrift (FR-78)', () => {
  it('warns only above the threshold, both ways', () => {
    expect(isDrift({ tokenizer: 400, actual: 412 }, 3)).toBe(false);
    expect(isDrift({ tokenizer: 400, actual: 420 }, 3)).toBe(true);
    expect(isDrift({ tokenizer: 400, actual: 380 }, 3)).toBe(true);
    expect(isDrift({ tokenizer: 400, actual: 420 }, 10)).toBe(false);
  });
});

describe('appendSample (FR-76)', () => {
  it('keeps the last samples, the oldest go first', () => {
    const full = Array.from({ length: SAMPLES_KEPT }, (_, index) => ({ actual: index }));
    const next = appendSample(full, { actual: 'new' });
    expect(next).toHaveLength(SAMPLES_KEPT);
    expect(next[0]).toEqual({ actual: 1 });
    expect(next.at(-1)).toEqual({ actual: 'new' });
  });
});

describe('summarizeAccuracy (FR-79)', () => {
  it('uses ratios of sums and counts answers within the threshold', () => {
    const summary = summarizeAccuracy(
      {
        samples: [
          { rough: 1000, tokenizer: 300, actual: 300 },
          { rough: 1200, tokenizer: 400, actual: 412 },
          { rough: 1100, tokenizer: 400, actual: 440 },
        ],
        updatedAt: '2026-12-17T10:00:00.000Z',
      },
      3,
    );
    expect(summary).toEqual({
      samples: 3,
      tokenizerRatio: Math.round((1152 / 1100) * 1000) / 1000,
      roughRatio: Math.round((1152 / 3300) * 1000) / 1000,
      minRatio: 1,
      maxRatio: 1.1,
      driftWarningPercent: 3,
      withinThreshold: 2,
      updatedAt: '2026-12-17T10:00:00.000Z',
    });
  });

  it('gives zero and nulls without samples', () => {
    expect(summarizeAccuracy({ samples: [], updatedAt: null }, 5)).toEqual({
      samples: 0,
      tokenizerRatio: null,
      roughRatio: null,
      minRatio: null,
      maxRatio: null,
      driftWarningPercent: 5,
      withinThreshold: 0,
      updatedAt: null,
    });
  });
});
