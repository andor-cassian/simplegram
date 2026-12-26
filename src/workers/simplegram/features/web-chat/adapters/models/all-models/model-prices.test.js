import { describe, expect, it } from 'vitest';
import { NEURONS_PER_MILLION } from '../../../../../public/scripts/admin/cost-estimate.js';
import { PRICE } from '../llama-4-scout/price.js';

describe('model prices', () => {
  it('the admin page has the same Llama 4 Scout price as the server', () => {
    expect(NEURONS_PER_MILLION).toEqual(PRICE);
  });
});
