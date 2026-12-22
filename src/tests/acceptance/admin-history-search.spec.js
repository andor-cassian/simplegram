// Приёмочные тесты интерфейса этапа 10: лимит поисков в истории и оценка стоимости (US-30).
// Спецификация: docs/specs/agent-loop.md. Изменять только по явному запросу инженера (DEV-03).
// Тесты добавлены с разрешения инженера 2026-12-21.

import { test, expect } from '@playwright/test';
import { ADMIN_PATH, adminState, stubAdmin, field, saveButton } from './support/admin-page.js';

// Состояние админки этапа 10 (контракт 3.5.0).
function stage10State() {
  const state = adminState();
  const values = { ...state.values, recallTokens: 500, historySearches: 2 };
  return {
    ...state,
    values,
    defaults: { ...state.defaults, values },
    bounds: {
      ...state.bounds,
      recallTokens: { min: 0, max: 1000, step: 1 },
      historySearches: { min: 0, max: 3, step: 1 },
    },
  };
}

const costNeurons = async (page) => {
  const text = await page.getByText(/neurons per message/).textContent();
  return Number(text.match(/up to (\d+) neurons/)[1]);
};

test.describe('US-30. Лимит поисков в админке', () => {
  test('AC-134 поля поиска показывают значения и границы, 0 сохраняется', async ({ page }) => {
    const saved = await stubAdmin(page, { state: stage10State() });
    await page.goto(ADMIN_PATH);

    const searches = field(page, 'History searches per message');
    await expect(searches).toHaveValue('2');
    await expect(page.getByText(/^0–3/)).toBeVisible();
    await expect(field(page, 'History search, tokens')).toHaveValue('500');

    await searches.fill('0');
    await saveButton(page).click();

    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0].values.historySearches).toBe(0);
  });

  test('AC-137 оценка стоимости включает два дополнительных вызова ответа', async ({ page }) => {
    await stubAdmin(page, { state: stage10State() });
    await page.goto(ADMIN_PATH);
    const withSearches = await costNeurons(page);

    await field(page, 'History searches per message').fill('0');

    // Вызов ответа: 8 000 токенов промпта и 400 ответа ≈ 227,3 нейрона, два вызова ≈ 454,5.
    await expect.poll(() => costNeurons(page)).toBeLessThan(withSearches);
    const difference = withSearches - (await costNeurons(page));
    expect(difference).toBeGreaterThanOrEqual(454);
    expect(difference).toBeLessThanOrEqual(455);
  });
});
