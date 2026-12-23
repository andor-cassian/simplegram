// Приёмочные тесты страниц при ограничении чтения настроек. Спецификация: docs/specs/admin.md, FR-126.
// Изменять только по явному запросу инженера (DEV-03). Тесты добавлены с разрешения инженера 2026-12-23.

import { expect, test } from '@playwright/test';
import { ADMIN_API, ADMIN_PATH, PUBLIC_SETTINGS_API } from './support/admin-page.js';
import { messageInput, problem } from './support/page.js';

const limited = (route) => route.fulfill(problem(429, 'RATE_LIMITED'));

test('AC-143 чат при 429 на чтение настроек показывает значения по умолчанию', async ({ page }) => {
  await page.route(PUBLIC_SETTINGS_API, limited);
  await page.goto('/');
  await messageInput(page).fill('Hello');

  await expect(page.getByText('5 / 1200')).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('AC-143 админка при 429 на чтение настроек показывает ошибку и Retry', async ({ page }) => {
  await page.route(ADMIN_API, limited);
  await page.goto(ADMIN_PATH);

  await expect(page.getByText("Couldn't load settings.")).toBeVisible();
  await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
});
