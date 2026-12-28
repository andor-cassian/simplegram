import { describe, expect, it } from 'vitest';
import { REPLY_TOKEN_BUDGET } from '../../../features/web-chat/domain/reply-token-budget.js';
import { REPLY_TOKENS_PER_MESSAGE, estimateCost } from './cost-estimate.js';

const defaults = {
  promptBudgetTokens: 8000,
  replyMaxTokens: 400,
  summaryLengthTokens: 500,
  maxMessageTokens: 400,
  pinnedFactsTokens: 300,
};
const promptTokens = { system: 265, compact: 264, extract: 500 };

describe('estimateCost (FR-34, FR-51, NFR-19)', () => {
  it('defaults: reply at full budget, compaction and fact extraction, about 541 neurons', () => {
    // reply: 8000 in, 400 out ≈ 227.3; compaction: 7999 in, 600 out (сводка + 100, без фактов с
    // этапа 9, FR-101) ≈ 242.7; extraction: 500 + 300 + 400 + 400 in, 400 out ≈ 70.2 (FR-104).
    // Было 525 на этапе 8: верхняя граница выросла на 3 % (NFR-34 — не больше 15 %).
    expect(estimateCost(defaults, promptTokens)).toEqual({ neurons: 541, messagesPerDay: 18 });
  });

  it('adds a reply call for every allowed history search (FR-123, AC-137, NFR-40)', () => {
    // Три вызова ответа по 227,3 вместо одного: 541 + 2 × 227,3 ≈ 995 — меньше 2 × 541 (NFR-40).
    expect(estimateCost({ ...defaults, historySearches: 2 }, promptTokens)).toEqual({
      neurons: 995,
      messagesPerDay: 10,
    });
    expect(estimateCost({ ...defaults, historySearches: 0 }, promptTokens).neurons).toBe(541);
  });

  it('AC-250 counts reply calls for at most 30,000 tokens a message (FR-227)', () => {
    expect(REPLY_TOKENS_PER_MESSAGE).toBe(REPLY_TOKEN_BUDGET);
    // 30 000 / 8 400 ≈ 3,57 вызова по 227,3 вместо десяти: 811,7 + 242,7 + 70,2 ≈ 1 125.
    const nine = estimateCost({ ...defaults, historySearches: 9 }, promptTokens);
    expect(nine.neurons).toBe(1125);
    // Маленький промпт: все десять вызовов помещаются в бюджет и считаются полностью.
    const small = { ...defaults, promptBudgetTokens: 2000 };
    const one = estimateCost({ ...small, historySearches: 0 }, promptTokens).neurons;
    const ten = estimateCost({ ...small, historySearches: 9 }, promptTokens).neurons;
    expect(ten - one).toBeCloseTo(9 * 80, -1);
  });

  it('AC-250 never counts less than one full reply call', () => {
    const thinking = {
      inputNeuronsPerMillion: 24_545,
      outputNeuronsPerMillion: 77_273,
      reasoningTokens: 30_000,
    };
    const off = estimateCost({ ...defaults, historySearches: 0 }, promptTokens, thinking);
    const on = estimateCost({ ...defaults, historySearches: 9 }, promptTokens, thinking);
    expect(on.neurons).toBe(off.neurons);
  });

  it('leaves extraction out when the server sent no extraction prompt (before contract 3.4.0)', () => {
    const { extract, ...stage8 } = promptTokens;
    expect(extract).toBe(500);
    expect(estimateCost(defaults, stage8).neurons).toBe(470);
  });

  it('largest allowed values stay within about 9 % of the daily quota (NFR-19, NFR-34)', () => {
    const largest = {
      promptBudgetTokens: 12000,
      replyMaxTokens: 800,
      summaryLengthTokens: 1000,
      maxMessageTokens: 600,
      pinnedFactsTokens: 1000,
    };
    // Промпты компактинга и извлечения наибольшей длины (3 000 символов) — около 700 токенов.
    // На этапе 8 было 801: рост не больше 15 % (NFR-34).
    const { neurons } = estimateCost(largest, { system: 265, compact: 700, extract: 700 });

    expect(neurons).toBeLessThanOrEqual(921);
  });

  it('grows with the prompt budget', () => {
    const small = estimateCost({ ...defaults, promptBudgetTokens: 2000 }, promptTokens);

    expect(small.neurons).toBeLessThan(541);
    expect(small.messagesPerDay).toBeGreaterThan(18);
  });

  it('a longer system prompt leaves less of the budget for compaction', () => {
    const longSystem = estimateCost(defaults, { ...promptTokens, system: 1265 });

    expect(longSystem.neurons).toBeLessThan(541);
  });
});
