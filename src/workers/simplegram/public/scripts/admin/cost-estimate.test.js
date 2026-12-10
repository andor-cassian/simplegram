import { describe, expect, it } from 'vitest';
import { estimateCost } from './cost-estimate.js';

const defaults = {
  promptBudgetChars: 12000,
  replyMaxTokens: 400,
  summaryMaxTokens: 600,
};
const prompts = { compact: 'c'.repeat(1333) };

describe('estimateCost (FR-34, NFR-15)', () => {
  it('defaults: reply at full budget plus compaction', () => {
    // reply: 3000 in, 400 out ≈ 104.6; compaction: 3334 in, 600 out ≈ 128.2.
    expect(estimateCost(defaults, prompts)).toEqual({ neurons: 233, messagesPerDay: 42 });
  });

  it('largest allowed values stay within 5 % of the daily quota', () => {
    const largest = { promptBudgetChars: 24000, replyMaxTokens: 800, summaryMaxTokens: 1000 };
    const { neurons } = estimateCost(largest, { compact: 'c'.repeat(3000) });

    expect(neurons).toBeLessThanOrEqual(500);
  });

  it('grows with the prompt budget', () => {
    const small = estimateCost({ ...defaults, promptBudgetChars: 4000 }, prompts);

    expect(small.neurons).toBeLessThan(233);
    expect(small.messagesPerDay).toBeGreaterThan(42);
  });
});
