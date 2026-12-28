// Приёмочные тесты открытого документа и его чанков. Спецификация: docs/specs/manage-documents.md, US-63.
// Изменять только по явному запросу инженера (DEV-03). Добавлены с разрешения инженера 2026-12-28.

import { test, expect } from '@playwright/test';
import { documentOf, processing, stubServer } from './support/documents-page.js';

const open = (page) => page.goto('/admin/documents');
const row = (page, name) => page.locator('#documents-list > li').filter({ hasText: name });

test.describe('US-63. Чанки', () => {
  test('AC-264 текст и чанки с разделом, токенами и ключевыми словами', async ({ page }) => {
    await stubServer(page, { documents: [documentOf()] });
    await open(page);
    await page.getByRole('button', { name: 'ships.md', exact: true }).click();

    await expect(page.getByRole('heading', { name: 'ships.md' })).toBeFocused();
    await expect(page.getByRole('heading', { name: 'Chunks: 24 of 24 loaded' })).toBeVisible();
    await expect(page.locator('#document-chunks summary')).toHaveText([
      '1 · Imperial I · 12 tokens',
      '2 · Imperial II · 9 tokens',
    ]);
    await page.getByText('1 · Imperial I · 12 tokens').click();
    await expect(page.getByText('Keywords: TIE/ln')).toBeVisible();
    // Текст документа — данные: разметка в нём не выполняется (TM-002).
    await expect(page.getByText('<b>TIE</b>')).toBeVisible();

    await page.getByRole('button', { name: '← All documents' }).click();
    await expect(row(page, 'ships.md')).toBeVisible();
  });

  test('AC-264 у открытого документа видно, сколько чанков загружено, число растёт само', async ({
    page,
  }) => {
    const splitting = processing({ chunkCount: null, vectorCount: 0 });
    const server = await stubServer(page, { documents: [splitting] });
    await open(page);
    await page.getByRole('button', { name: 'ships.md', exact: true }).click();
    const title = page.locator('#chunks-title');
    await expect(title).toHaveText('Splitting into chunks…');

    server.documents = [processing({ chunkCount: 117, vectorCount: 40 })];
    await expect(title).toHaveText('Chunks: 40 of 117 loaded');
    await expect(page.locator('#document-chunks summary')).toHaveCount(2);
    await page.locator('#document-chunks summary').first().click();
    server.documents = [processing({ chunkCount: 117, vectorCount: 60 })];
    await expect(title).toHaveText('Chunks: 60 of 117 loaded');
    // Раскрытый чанк при обновлении не закрывается.
    await expect(page.getByText('Keywords: TIE/ln')).toBeVisible();

    server.documents = [documentOf({ chunkCount: 117, vectorCount: 117 })];
    await expect(title).toHaveText('Chunks: 117 of 117 loaded');
    await expect(page.locator('#document-details')).toContainText('Ready');
    const calls = server.listCalls;
    await page.waitForTimeout(2000);
    expect(server.listCalls).toBe(calls);
  });
});
