import { describe, expect, it } from 'vitest';
import { estimateCost } from './cost-estimate.js';

const defaults = {
  promptBudgetTokens: 8000,
  replyMaxTokens: 400,
  summaryLengthTokens: 500,
};
const promptTokens = { system: 265, compact: 264 };

describe('estimateCost (FR-34, FR-51, NFR-19)', () => {
  it('defaults: reply at full budget plus compaction with facts, about 525 neurons', () => {
    // reply: 8000 in, 400 out ≈ 227.3; compaction: 7999 in, 1300 out (сводка + 100 + 700 на факты,
    // FR-66) ≈ 296.8. Блок «Из памяти» входит в бюджет ответа и оценку не меняет (FR-65).
    expect(estimateCost(defaults, promptTokens)).toEqual({ neurons: 525, messagesPerDay: 19 });
  });

  it('largest allowed values stay within about 8 % of the daily quota (NFR-19, NFR-23)', () => {
    const largest = { promptBudgetTokens: 12000, replyMaxTokens: 800, summaryLengthTokens: 1000 };
    // Промпт компактинга наибольшей длины (3 000 символов) — около 700 токенов.
    const { neurons } = estimateCost(largest, { system: 265, compact: 700 });

    expect(neurons).toBeLessThanOrEqual(810);
  });

  it('grows with the prompt budget', () => {
    const small = estimateCost({ ...defaults, promptBudgetTokens: 2000 }, promptTokens);

    expect(small.neurons).toBeLessThan(525);
    expect(small.messagesPerDay).toBeGreaterThan(19);
  });

  it('a longer system prompt leaves less of the budget for compaction', () => {
    const longSystem = estimateCost(defaults, { ...promptTokens, system: 1265 });

    expect(longSystem.neurons).toBeLessThan(525);
  });
});
