// Скрытые состояния админки не видны (AUD-2026-007): после успешной загрузки нет ни общей кнопки
// Retry, ни ошибки блока «Token accuracy». Правило display у класса перебивало атрибут hidden.

import { test, expect } from '@playwright/test';
import { json } from '../acceptance/support/page.js';
import { ADMIN_PATH, stubAdmin } from '../acceptance/support/admin-page.js';

const accuracy = {
  samples: 1,
  tokenizerRatio: 1,
  roughRatio: 0.319,
  minRatio: 1,
  maxRatio: 1,
  driftWarningPercent: 3,
  withinThreshold: 1,
  updatedAt: '2026-12-17T05:27:59.784Z',
};

test('после загрузки скрытые сообщения об ошибке и кнопки Retry не видны', async ({ page }) => {
  await stubAdmin(page);
  await page.route('**/api/v1/admin/token-accuracy', (route) => route.fulfill(json(accuracy)));
  await page.goto(ADMIN_PATH);

  const block = page.getByRole('region', { name: 'Token accuracy' });
  await expect(block).toContainText('1 of 1 within 3 %');
  await expect(page.getByText("Couldn't load token accuracy.")).toBeHidden();
  await expect(page.getByText('Loading token accuracy…')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Retry' })).toHaveCount(0);
});
