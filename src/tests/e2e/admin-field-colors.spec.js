// Тема сайта может отличаться от темы системы. Поля ввода и списки брали цвет текста у системы, и
// светлый текст оказывался на светлом фоне.

import { test, expect } from '@playwright/test';
import { ADMIN_PATH, field, stubAdmin } from '../acceptance/support/admin-page.js';
import { themeToggle } from '../acceptance/support/page.js';

const styleOf = (locator, name) =>
  locator.evaluate((element, property) => window.getComputedStyle(element)[property], name);

for (const system of ['light', 'dark']) {
  test(`система ${system}, тема сайта другая: текст полей в цвете темы`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: system });
    await stubAdmin(page);
    await page.goto(ADMIN_PATH);
    await expect(field(page, 'Reply temperature')).toBeVisible();

    await themeToggle(page).click();

    const site = system === 'dark' ? 'light' : 'dark';
    const textColor = await styleOf(page.locator('body'), 'color');
    await expect(field(page, 'Reply temperature')).toHaveCSS('color', textColor);
    await expect(page.locator('#active-model')).toHaveCSS('color', textColor);
    await expect(page.locator('html')).toHaveCSS('color-scheme', site);
  });
}
