// Приёмочные тесты интерфейса этапа 6: настройка подгрузки и описание обработки данных.
// Спецификация: docs/specs/long-term-memory.md. Изменять только по явному запросу инженера (DEV-03).
// Тесты добавлены с разрешения инженера 2026-12-15. Этап 10: AC-75 изменён с разрешения инженера
// 2026-12-21 — поле подгрузки стало бюджетом search_history (docs/specs/agent-loop.md).

import { test, expect } from '@playwright/test';
import { PRIVACY_NOTE } from './support/page.js';
import {
  ADMIN_PATH,
  adminState,
  stubAdmin,
  stubAdminProblem,
  field,
  saveButton,
} from './support/admin-page.js';

// Состояние админки этапа 6: у параметров есть recallTokens (контракт 3.1.0).
function stage6State() {
  const state = adminState();
  const values = { ...state.values, recallTokens: 500 };
  return {
    ...state,
    values,
    defaults: { ...state.defaults, values },
    bounds: { ...state.bounds, recallTokens: { min: 0, max: 1000, step: 1 } },
  };
}

test.describe('US-17. Настройка подгрузки', () => {
  test('AC-75 Поле «History search, tokens» сохраняется вместе с остальными параметрами', async ({
    page,
  }) => {
    const saved = await stubAdmin(page, { state: stage6State() });
    await page.goto(ADMIN_PATH);

    const recall = field(page, 'History search, tokens');
    await expect(recall).toHaveValue('500');
    // Этап 10 (изменено с разрешения инженера 2026-12-21): бюджет общий для всех поисков сообщения.
    await expect(
      page.getByText('0–1000, total for all searches of one message', { exact: true }),
    ).toBeVisible();
    // Оценка стоимости — верхняя граница при полном бюджете; подгрузка входит в бюджет и её
    // не меняет (изменено с разрешения инженера 2026-12-15).

    await recall.fill('0');
    await saveButton(page).click();

    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0].values.recallTokens).toBe(0);
  });

  test('AC-75 Значение вне границ отмечается у поля', async ({ page }) => {
    await stubAdmin(page, {
      state: stage6State(),
      onSave: () =>
        stubAdminProblem(400, 'VALIDATION_ERROR', {
          field: 'values.recallTokens',
          detail: 'History search, tokens must be from 0 to 1000.',
        }),
    });
    await page.goto(ADMIN_PATH);

    await field(page, 'History search, tokens').fill('1200');
    await saveButton(page).click();

    await expect(field(page, 'History search, tokens')).toHaveAttribute('aria-invalid', 'true');
  });
});

test.describe('US-16. Описание обработки данных', () => {
  test('AC-81 Описание обработки упоминает факты', async ({ page }) => {
    await page.goto('/');

    const note = page.getByText(PRIVACY_NOTE, { exact: false });
    await expect(note).toContainText(
      'Imperial-Comnet/HOLONET-01 is a personal, non-commercial study project. Your messages, a short summary and key facts from them are stored on Cloudflare',
    );
  });
});
