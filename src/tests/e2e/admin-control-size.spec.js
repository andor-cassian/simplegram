// Поля, списки и кнопки админки одного размера (FR-248).

import { test, expect } from '@playwright/test';
import { documentOf, stubServer } from '../acceptance/support/documents-page.js';
import { ADMIN_PATH, field, stubAdmin } from '../acceptance/support/admin-page.js';

const CONTROLS = 'main .field__input, main .admin__button:not(.admin__button--small)';

const sizesOf = (page, selector = CONTROLS) =>
  page.locator(selector).evaluateAll((elements) => {
    const visible = elements.filter((element) => element.checkVisibility());
    const sizes = visible.map((element) => {
      const { borderRadius } = getComputedStyle(element);
      return `${Math.round(element.getBoundingClientRect().height)}px ${borderRadius}`;
    });
    return [...new Set(sizes)];
  });

test('FR-248 настройки: у полей и кнопок одна высота, правка её не меняет', async ({ page }) => {
  await stubAdmin(page);
  await page.goto(ADMIN_PATH);
  await field(page, 'Window, tokens').fill('3000');

  expect(await sizesOf(page)).toEqual(['36px 8px']);
});

test('FR-248 документы и окно подтверждения: размер тот же', async ({ page }) => {
  await stubServer(page, { documents: [documentOf({ chunkSize: 200 })] });
  await page.goto('/admin/documents');
  await page.getByRole('button', { name: 'Delete: ships.md' }).click();

  expect(await sizesOf(page)).toEqual(['36px 8px']);
  expect(await sizesOf(page, '#documents-list .admin__button')).toEqual(['28px 8px']);
  expect(await sizesOf(page, '.dialog__actions button')).toEqual(['36px 8px']);
});

test('FR-248 чаты пользователей: поле поиска и кнопка одного размера', async ({ page }) => {
  await page.goto('/admin/chats');
  await expect(page.getByRole('button', { name: 'Search' })).toBeVisible();

  expect(
    await sizesOf(page, '.chats__search .field__input, .chats__search .admin__button'),
  ).toEqual(['36px 8px']);
});
