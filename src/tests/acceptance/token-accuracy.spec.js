// Приёмочные тесты интерфейса этапа 7: блок «Token accuracy» и порог предупреждения в админке.
// Спецификация: docs/specs/token-accuracy.md. Изменять только по явному запросу инженера (DEV-03).
// Тесты добавлены с разрешения инженера 2026-12-17.

import { test, expect } from '@playwright/test';
import { json, problem } from './support/page.js';
import { ADMIN_PATH, adminState, stubAdmin, field, saveButton } from './support/admin-page.js';

const TOKEN_ACCURACY_API = '**/api/v1/admin/token-accuracy';

// Состояние админки этапа 7: параметры этапов 6 и 7 (контракт 3.2.0).
function stage7State() {
  const state = adminState();
  const values = { ...state.values, recallTokens: 500, driftWarningPercent: 3 };
  return {
    ...state,
    values,
    defaults: { ...state.defaults, values },
    bounds: {
      ...state.bounds,
      recallTokens: { min: 0, max: 1000, step: 1 },
      driftWarningPercent: { min: 1, max: 20, step: 1 },
    },
  };
}

const twentySamples = {
  samples: 20,
  tokenizerRatio: 1,
  roughRatio: 0.321,
  minRatio: 1,
  maxRatio: 1,
  driftWarningPercent: 3,
  withinThreshold: 20,
  updatedAt: '2026-12-17T10:00:00.000Z',
};

const block = (page) => page.getByRole('region', { name: 'Token accuracy' });

test.describe('US-19. Блок «Token accuracy»', () => {
  test('AC-91 Блок показывает образцы, коэффициенты и долю в пределах порога', async ({ page }) => {
    await stubAdmin(page, { state: stage7State() });
    await page.route(TOKEN_ACCURACY_API, (route) => route.fulfill(json(twentySamples)));
    await page.goto(ADMIN_PATH);

    await expect(block(page)).toContainText('20 samples');
    await expect(block(page)).toContainText('1.000');
    await expect(block(page)).toContainText('0.321');
    await expect(block(page)).toContainText('20 of 20 within 3 %');
  });

  test('AC-92 Образцов ещё нет', async ({ page }) => {
    await stubAdmin(page, { state: stage7State() });
    await page.route(TOKEN_ACCURACY_API, (route) =>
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

    await expect(block(page)).toContainText('No data yet');
    // Этап 10 (изменено с разрешения инженера 2026-12-21): поле переименовано.
    await expect(field(page, 'History search, tokens')).toHaveValue('500');
  });

  test('AC-93 Сбой загрузки блока: сообщение и Retry, форма работает', async ({ page }) => {
    const saved = await stubAdmin(page, { state: stage7State() });
    let calls = 0;
    await page.route(TOKEN_ACCURACY_API, (route) => {
      calls += 1;
      return route.fulfill(calls === 1 ? problem(500, 'INTERNAL_ERROR') : json(twentySamples));
    });
    await page.goto(ADMIN_PATH);

    await expect(block(page)).toContainText("Couldn't load token accuracy");
    await saveButton(page).click();
    await expect.poll(() => saved.length).toBe(1);

    await block(page).getByRole('button', { name: 'Retry' }).click();
    await expect(block(page)).toContainText('20 of 20 within 3 %');
  });
});

test.describe('US-20. Порог предупреждения', () => {
  test('AC-94 Поле «Token drift warning, %» сохраняется вместе с остальными параметрами', async ({
    page,
  }) => {
    const saved = await stubAdmin(page, { state: stage7State() });
    await page.goto(ADMIN_PATH);

    const threshold = field(page, 'Token drift warning, %');
    await expect(threshold).toHaveValue('3');
    await expect(page.getByText('1–20', { exact: true })).toBeVisible();

    await threshold.fill('10');
    await saveButton(page).click();

    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0].values.driftWarningPercent).toBe(10);
  });
});
