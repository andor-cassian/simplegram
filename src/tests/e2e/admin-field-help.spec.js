// Подсказки настроек в админке (docs/specs/admin.md, FR-229).

import { test, expect } from '@playwright/test';
import { ADMIN_PATH, adminState, field, stubAdmin } from '../acceptance/support/admin-page.js';

const helpButton = (page, label) =>
  page.getByRole('button', { name: `About: ${label}`, exact: true });

test.beforeEach(async ({ page }) => {
  await stubAdmin(page, { state: adminState() });
  await page.goto(ADMIN_PATH);
  await expect(field(page, 'Window, tokens')).toBeVisible();
});

test('AC-252 описание видно при наведении и на само описание, затем скрывается', async ({
  page,
}) => {
  const tip = page.getByRole('tooltip');
  await expect(tip).toHaveCount(0);

  await helpButton(page, 'Window, tokens').hover();
  await expect(tip).toContainText('recent conversation');
  await tip.hover();
  await expect(tip).toBeVisible();

  await page.getByRole('heading', { name: 'Prompts' }).hover();
  await expect(tip).toHaveCount(0);
});

test('AC-252 описание видно при фокусе, Esc скрывает его и оставляет фокус', async ({ page }) => {
  const button = helpButton(page, 'Retention, days');
  await button.focus();
  await expect(page.getByRole('tooltip')).toContainText('deleted');

  await page.keyboard.press('Escape');

  await expect(page.getByRole('tooltip')).toHaveCount(0);
  await expect(button).toBeFocused();
});

test('AC-252 у каждой настройки есть описание: на экране и не закрывает поле', async ({ page }) => {
  const buttons = await page.getByRole('button', { name: /^About: / }).all();
  const inputs = page.locator('.admin__group input[type="number"]:visible');
  expect(buttons).toHaveLength(await inputs.count());
  const { width } = page.viewportSize();
  for (const [index, button] of buttons.entries()) {
    await button.focus();
    const tip = await page.getByRole('tooltip').boundingBox();
    const input = await inputs.nth(index).boundingBox();
    expect(tip.x).toBeGreaterThanOrEqual(0);
    expect(tip.x + tip.width).toBeLessThanOrEqual(width);
    expect(tip.y).toBeGreaterThanOrEqual(0);
    expect(tip.y + tip.height).toBeLessThanOrEqual(input.y);
  }
});
