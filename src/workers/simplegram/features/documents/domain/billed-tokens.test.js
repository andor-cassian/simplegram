// Оплаченные токены моделей поиска (FR-246, FR-262).

import { describe, expect, it } from 'vitest';
import { billedTokens } from './billed-tokens.js';

describe('billedTokens', () => {
  it('counts every text as long as the longest one', () => {
    expect(billedTokens([100, 300, 200])).toBe(billedTokens([300, 300, 300]));
  });

  it('counts more tokens than the Llama 4 vocabulary', () => {
    expect(billedTokens([100])).toBe(113);
  });

  it('is zero without texts', () => {
    expect(billedTokens([])).toBe(0);
  });
});
