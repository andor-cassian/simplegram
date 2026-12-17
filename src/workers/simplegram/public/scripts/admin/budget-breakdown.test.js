import { describe, expect, it } from 'vitest';
import { budgetBreakdown, foldEveryMessages } from './budget-breakdown.js';

const values = {
  promptBudgetTokens: 8000,
  windowMaxTokens: 4000,
  windowAfterFoldTokens: 1500,
  summaryLengthTokens: 500,
  maxMessageTokens: 400,
  recallTokens: 500,
  compressAtPercent: 60,
};

describe('budgetBreakdown (FR-85)', () => {
  it('sums the parts like the server budget rule and shows the threshold in tokens', () => {
    expect(budgetBreakdown(values, 329)).toEqual({
      parts: { system: 329, summary: 500, recall: 500, window: 4000, message: 400, reserve: 100 },
      total: 5829,
      budget: 8000,
      threshold: { percent: 60, tokens: 4800 },
    });
  });

  it('has no threshold when the server did not send one', () => {
    const { compressAtPercent, ...stage7 } = values;
    expect(compressAtPercent).toBe(60);
    expect(budgetBreakdown(stage7, 329)).not.toHaveProperty('threshold');
  });
});

describe('foldEveryMessages (FR-86)', () => {
  it('counts 300-token pairs that fit under the threshold after a fold', () => {
    // (4 800 − 329 − 500 − 500 − 1 500 − 400) / 300 = 5,2.
    expect(foldEveryMessages(values, 329)).toBe(5);
    expect(foldEveryMessages({ ...values, compressAtPercent: 70 }, 329)).toBe(7);
  });

  it('is at least 1 and null without a threshold', () => {
    expect(foldEveryMessages({ ...values, windowAfterFoldTokens: 3000 }, 329)).toBe(1);
    const { compressAtPercent, ...stage7 } = values;
    expect(compressAtPercent).toBe(60);
    expect(foldEveryMessages(stage7, 329)).toBeNull();
  });
});
