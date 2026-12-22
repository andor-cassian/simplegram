// Приёмочные тесты интерфейса этапа 8: порог раннего сжатия, распределение бюджета, частота сводки.
// Спецификация: docs/specs/early-compression.md. Изменять только по явному запросу инженера (DEV-03).
// Тесты добавлены с разрешения инженера 2026-12-17.

import { test, expect } from '@playwright/test';
import { json } from './support/page.js';
import { ADMIN_PATH, adminState, stubAdmin, field, saveButton } from './support/admin-page.js';

// Состояние админки этапа 8 (контракт 3.3.0); системный промпт заглушки — 265 токенов.
function stage8State() {
  const state = adminState();
  const values = {
    ...state.values,
    recallTokens: 500,
    driftWarningPercent: 3,
    compressAtPercent: 60,
  };
  return {
    ...state,
    values,
    defaults: { ...state.defaults, values },
    bounds: {
      ...state.bounds,
      recallTokens: { min: 0, max: 1000, step: 1 },
      driftWarningPercent: { min: 1, max: 20, step: 1 },
      compressAtPercent: { min: 50, max: 70, step: 1 },
    },
  };
}

async function openAdmin(page) {
  const saved = await stubAdmin(page, { state: stage8State() });
  await page.route('**/api/v1/admin/token-accuracy', (route) =>
    route.fulfill(
      json({
        samples: 0,
        tokenizerRatio: null,
        roughRatio: null,
        minRatio: null,
        maxRatio: null,
        driftWarningPercent: 3,
        withinThreshold: 0,
        updatedAt: null,
      }),
    ),
  );
  await page.goto(ADMIN_PATH);
  return saved;
}

const breakdown = (page) => page.locator('#budget-breakdown');
const frequency = (page) => page.locator('#summary-frequency');

test.describe('US-22. Порог раннего сжатия и бюджет промпта', () => {
  test('AC-102 поле «Compress at, % of budget» сохраняется', async ({ page }) => {
    const saved = await openAdmin(page);

    const threshold = field(page, 'Compress at, % of budget');
    await expect(threshold).toHaveValue('60');
    await expect(page.getByText('50–70', { exact: true })).toBeVisible();

    await threshold.fill('50');
    await saveButton(page).click();

    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0].values.compressAtPercent).toBe(50);
  });

  test('AC-106 распределение бюджета по частям и порог в токенах', async ({ page }) => {
    await openAdmin(page);

    // 265 + 500 + 500 + 4 000 + 400 + 100 = 5 765 из 8 000.
    await expect(breakdown(page)).toContainText('System prompt 265');
    await expect(breakdown(page)).toContainText('summary 500');
    // Этап 10 (изменено с разрешения инженера 2026-12-21): часть бюджета — результаты поиска.
    await expect(breakdown(page)).toContainText('search 500');
    await expect(breakdown(page)).toContainText('window 4000');
    await expect(breakdown(page)).toContainText('message 400');
    await expect(breakdown(page)).toContainText('reserve 100');
    await expect(breakdown(page)).toContainText('5765 of 8000');
    await expect(breakdown(page)).toContainText('Compression at 60 % = 4800 tokens');

    await field(page, 'Prompt budget, tokens').fill('10000');

    await expect(breakdown(page)).toContainText('Compression at 60 % = 6000 tokens');
  });

  test('AC-107 частота сводки в оценке стоимости', async ({ page }) => {
    await openAdmin(page);

    // (4 800 − 265 − 500 − 500 − 2 000 − 400) / 300 = 3,8 → примерно раз в 3 сообщения.
    await expect(frequency(page)).toContainText('about every 3 messages');

    await field(page, 'Compress at, % of budget').fill('70');

    // (5 600 − 3 665) / 300 = 6,4 → раз в 6 сообщений.
    await expect(frequency(page)).toContainText('about every 6 messages');
  });
});
