// Приёмочные тесты: буквы Aurebesh в чате и админке (US-41). Спецификация: docs/specs/aurebesh.md.
// Изменять только по явному запросу инженера (DEV-03).

import { test, expect } from '@playwright/test';
import { ADMIN_PATH, field, stubAdmin } from './support/admin-page.js';
import { messageInput } from './support/page.js';

const toAurebesh = (page) => page.getByRole('button', { name: 'Switch to Aurebesh letters' });
const toEnglish = (page) => page.getByRole('button', { name: 'Switch to English letters' });
const AUREBESH = /^"?Aurebesh/;
const SITE_NAME = 'Imperial-Comnet/HOLONET-01';

async function expectAurebesh(page, isOn) {
  const body = page.locator('body');
  if (isOn) await expect(body).toHaveCSS('font-family', AUREBESH);
  else await expect(body).not.toHaveCSS('font-family', AUREBESH);
}

test.describe('US-41. Буквы Aurebesh', () => {
  test('AC-190 чат: переключение на лету, введённый текст на месте', async ({ page }) => {
    await page.goto('/');
    await expectAurebesh(page, false);
    await messageInput(page).fill('Hello');

    await toAurebesh(page).click();
    await expectAurebesh(page, true);
    await expect(messageInput(page)).toHaveValue('Hello');
    const loaded = await page.evaluate(() => document.fonts.load('16px Aurebesh', 'A'));
    expect(loaded).toHaveLength(1);

    await toEnglish(page).click();
    await expectAurebesh(page, false);
  });

  test('AC-190 админка: переключение не теряет правку', async ({ page }) => {
    await stubAdmin(page);
    await page.goto(ADMIN_PATH);
    await field(page, 'Window, tokens').fill('3000');

    await toAurebesh(page).click();

    await expectAurebesh(page, true);
    await expect(field(page, 'Window, tokens')).toHaveCSS('font-family', AUREBESH);
    await expect(field(page, 'Window, tokens')).toHaveValue('3000');
    await expect(toEnglish(page)).not.toHaveCSS('font-family', AUREBESH);
  });

  test('AC-191 выбор действует после обновления и в админке', async ({ page }) => {
    await stubAdmin(page);
    await page.goto('/');
    await toAurebesh(page).click();

    await page.reload();
    await expectAurebesh(page, true);
    await page.goto(ADMIN_PATH);
    await expectAurebesh(page, true);
  });

  test('AC-192 испорченное значение: обычные буквы', async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('simplegram.lettering', 'klingon'));
    await page.goto('/');

    await expectAurebesh(page, false);
    await expect(toAurebesh(page)).toBeVisible();
  });

  test('AC-192 хранилище недоступно: переключатель работает', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('denied', 'SecurityError');
        },
      });
    });
    await page.goto('/');
    await expectAurebesh(page, false);

    await toAurebesh(page).click();
    await expectAurebesh(page, true);
  });

  for (const [name, path] of [
    ['чат', '/'],
    ['админка', ADMIN_PATH],
  ]) {
    test(`AC-193 ${name}: новое название в шапке и на вкладке`, async ({ page }) => {
      await stubAdmin(page);
      await page.goto(path);

      await expect(page.getByRole('heading', { level: 1 })).toContainText(SITE_NAME);
      await expect(page).toHaveTitle(new RegExp(`^${SITE_NAME}`));
    });
  }

  test('AC-190 кнопки шапки не сжимаются и не наезжают на название', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto('/');
    await toAurebesh(page).click();

    const toggle = await toEnglish(page).boundingBox();
    expect(toggle.width).toBeGreaterThanOrEqual(44);
    const title = await page.locator('.app-title').boundingBox();
    // Кнопка New chat ушла во вкладки, в шапке осталась кнопка букв — изменено
    // с разрешения инженера 2026-12-28 (вкладки чатов, docs/specs/chat-tabs.md).
    const isBeside = title.x + title.width <= toggle.x;
    const isAbove = title.y + title.height <= toggle.y;
    expect(isBeside || isAbove).toBe(true);
    const extraWidth = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(extraWidth).toBeLessThanOrEqual(0);
  });
});
