// Несохранённые правки в админке: браузер спрашивает подтверждение перед уходом (FM-022).

import { test, expect } from '@playwright/test';
import { ADMIN_PATH, field, stubAdmin } from '../acceptance/support/admin-page.js';

async function leave(page) {
  const dialog = new Promise((resolve) => {
    page.once('dialog', async (shown) => {
      resolve(shown.type());
      await shown.accept();
    });
    page.once('close', () => resolve(null));
  });
  await page.close({ runBeforeUnload: true });
  return dialog;
}

test('уход с несохранёнными правками требует подтверждения', async ({ page }) => {
  await stubAdmin(page);
  await page.goto(ADMIN_PATH);
  await field(page, 'Window, tokens').fill('3000');

  expect(await leave(page)).toBe('beforeunload');
});

test('без правок страница закрывается без вопроса', async ({ page }) => {
  await stubAdmin(page);
  await page.goto(ADMIN_PATH);
  await field(page, 'Window, tokens').click();

  expect(await leave(page)).toBeNull();
});
