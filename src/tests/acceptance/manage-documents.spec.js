// Приёмочные тесты страницы «Manage Documents». Спецификация: docs/specs/manage-documents.md, US-60…US-63.
// Изменять только по явному запросу инженера (DEV-03). Добавлены с разрешения инженера 2026-12-28.
//
// Страницу и права отдаёт настоящий воркер; документы подменяются на уровне сети (TEST-05): Vectorize и
// модели в локальном сервере нет.

import { test, expect } from '@playwright/test';
import { sessionFile } from '../support/browser-session.js';
import { LIST, documentOf, id, processing, stubServer } from './support/documents-page.js';
import { json, problem } from './support/page.js';

const open = (page) => page.goto('/admin/documents');
const row = (page, name) => page.locator('#documents-list > li').filter({ hasText: name });
const dialog = (page) => page.getByRole('dialog');
const file = (name, text = 'text') => ({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
const upload = async (page, ...files) => {
  await page.getByLabel('Add documents').setInputFiles(files);
  await page.getByRole('button', { name: 'Upload' }).click();
};

test.describe('US-60. Загрузка', () => {
  test('AC-255 страница открывается из меню, документ появляется и становится Ready', async ({
    page,
  }) => {
    const server = await stubServer(page, {
      onUpload: (_, state) => {
        state.documents = [processing({ chunkCount: null, vectorCount: 0 })];
        return json(state.documents[0], 202);
      },
    });
    await page.goto('/admin/chats');
    await page.getByRole('button', { name: 'Admin menu' }).click();
    await page.getByRole('link', { name: 'Manage Documents' }).click();
    await expect(page).toHaveURL('/admin/documents');
    await expect(page.getByText('No documents yet. Add .md or .txt files.')).toBeVisible();
    await expect(page.getByText('Do not upload personal data.')).toBeVisible();

    await upload(page, file('ships.md'));

    await expect(page.locator('#upload-results')).toHaveText('ships.md: added');
    await expect(row(page, 'ships.md')).toContainText('18 KB · uploaded Dec 28, 2026');
    await expect(row(page, 'ships.md')).toContainText('Processing');
    server.documents = [documentOf()];
    await expect(row(page, 'ships.md')).toContainText('Ready');
    await expect(page.locator('#chats-status')).toHaveText('ships.md is ready.');
  });

  test('AC-256 причина рядом с именем файла, остальные файлы загружены', async ({ page }) => {
    const reason = {
      ...JSON.parse(problem(400, 'VALIDATION_ERROR').body),
      detail: 'The file is empty.',
    };
    await stubServer(page, {
      onUpload: ({ name }, state) => {
        if (name === 'empty.md') return json(reason, 400);
        if (name === 'broken.md') return problem(500, 'INTERNAL_ERROR');
        state.documents = [documentOf()];
        return json(processing(), 202);
      },
    });
    await open(page);

    await upload(page, file('empty.md'), file('broken.md'), file('ships.md'));

    await expect(page.locator('#upload-results li')).toHaveText([
      'empty.md: The file is empty.',
      "broken.md: couldn't upload, try again",
      'ships.md: added',
    ]);
    await expect(page.locator('#documents-list > li')).toHaveCount(1);
  });

  test('AC-257 замена только после подтверждения', async ({ page }) => {
    const server = await stubServer(page, {
      documents: [documentOf()],
      onUpload: ({ isReplacing }, state) => {
        if (!isReplacing) return problem(409, 'DOCUMENT_EXISTS');
        state.documents = [processing({ hasPreviousVersion: true })];
        return json(state.documents[0], 202);
      },
    });
    await open(page);
    await upload(page, file('ships.md'));
    await expect(dialog(page)).toContainText('ships.md already exists');
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(page.locator('#upload-results')).toHaveText('ships.md: not replaced');
    expect(server.uploads).toHaveLength(1);

    await upload(page, file('ships.md'));
    await dialog(page).getByRole('button', { name: 'Replace' }).click();

    await expect(page.locator('#upload-results')).toHaveText('ships.md: added');
    await expect(row(page, 'ships.md')).toContainText(
      'The previous version works until this one is ready.',
    );
    expect(server.uploads.map(({ isReplacing }) => isReplacing)).toEqual([false, false, true]);
  });

  test('AC-258 удаление после подтверждения', async ({ page }) => {
    const server = await stubServer(page, { documents: [documentOf()] });
    await open(page);
    const remove = page.getByRole('button', { name: 'Delete: ships.md' });
    await remove.click();
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    expect(server.documents).toHaveLength(1);

    await remove.click();
    await dialog(page).getByRole('button', { name: 'Delete document' }).click();

    await expect(page.locator('#chats-status')).toHaveText('Document deleted.');
    await expect(page.getByText('No documents yet.')).toBeVisible();
  });
});

test.describe('US-60. Нет доступа', () => {
  test.use({ storageState: sessionFile('ann') });
  test('AC-259 обычный пользователь попадает в чат', async ({ page }) => {
    await open(page);
    await expect(page).toHaveURL('/');
  });
});

test.describe('US-61. Ход и итог', () => {
  test('AC-260 шкала с числами обновляется сама, фокус не теряется', async ({ page }) => {
    const server = await stubServer(page, {
      documents: [processing({ chunkCount: 120, vectorCount: 40 })],
    });
    await open(page);
    const progress = page.getByRole('progressbar', { name: 'Embedding: 40 of 120 chunks' });
    await expect(progress).toHaveAttribute('value', '40');
    await expect(page.locator('#documents-list')).toContainText('Embedding: 40 of 120 chunks');
    await page.getByRole('button', { name: 'Delete: ships.md' }).focus();

    server.documents = [processing({ chunkCount: 120, vectorCount: 60 })];

    await expect(page.locator('#documents-list')).toContainText('Embedding: 60 of 120 chunks');
    await expect(page.getByRole('button', { name: 'Delete: ships.md' })).toBeFocused();
  });

  test('AC-260 когда всё обработано, страница перестаёт спрашивать сервер', async ({ page }) => {
    const server = await stubServer(page, { documents: [documentOf()] });
    await open(page);
    await expect(row(page, 'ships.md')).toBeVisible();
    await page.waitForTimeout(2500);
    expect(server.listCalls).toBe(1);
  });

  test('AC-261 итог рядом с состоянием', async ({ page }) => {
    await stubServer(page, { documents: [documentOf()] });
    await open(page);
    await expect(row(page, 'ships.md')).toContainText(
      '24 chunks · 24 vectors · 4.2 s · ≈6.31 neurons',
    );
    await expect(row(page, 'ships.md').getByRole('progressbar')).toHaveCount(0);
    const stored = page.getByRole('group', { name: 'Stored Documents' });
    await expect(stored.getByRole('listitem')).toHaveCount(1);
  });

  test('AC-261 вызов эмбеддингов в Statistics: вид Documents, вместо текста — где его искать', async ({
    page,
  }) => {
    const day = '2026-12-28';
    const totals = { calls: 1, neurons: 1.1 };
    const call = {
      id: id('c'),
      at: '2026-12-28T18:00:00.000Z',
      kind: 'embed',
      model: 'BGE-M3',
      outcome: 'ok',
      inputTokens: 1033,
      outputTokens: 0,
      neurons: 1.1,
      durationMs: 900,
      who: 'user',
      name: 'Local Admin',
      email: 'admin@example.com',
    };
    const days = [
      { day, messages: 0, callsWithoutUsage: 0, inputTokens: 1033, outputTokens: 0, ...totals },
    ];
    const statistics = '**/api/v1/admin/statistics/days';
    await page.route(statistics, (route) =>
      route.fulfill(json({ days, dailyLimitNeurons: 10_000, resetAt: '2026-12-29T00:00:00.000Z' })),
    );
    await page.route(`${statistics}/${day}`, (route) =>
      route.fulfill(json({ day, kinds: [{ kind: 'embed', ...totals }], people: [] })),
    );
    await page.route(`${statistics}/${day}/calls`, (route) =>
      route.fulfill(json({ calls: [call], nextCursor: null })),
    );
    await page.goto('/admin/statistics');
    await page.locator('#days-view .chats__item').click();
    await expect(page.getByRole('rowheader', { name: 'Documents' })).toBeVisible();
    await page.locator('#day-view .chats__item').click();
    await expect(page.locator('#call-gone')).toHaveText(
      'The text is not stored here. Open the document in Manage Documents.',
    );
  });

  test('AC-262 причина сбоя и Retry', async ({ page }) => {
    const server = await stubServer(page, {
      documents: [
        documentOf({
          status: 'failed',
          failure: 'neuronLimit',
          vectorCount: 20,
          neurons: null,
          processingMs: null,
        }),
      ],
    });
    await open(page);
    await expect(row(page, 'ships.md')).toContainText('Daily neuron limit reached.');

    await page.getByRole('button', { name: 'Retry: ships.md' }).click();

    await expect(page.locator('#documents-list')).toContainText('Embedding: 20 of 25 chunks');
    expect(server.processed).toEqual([id('a')]);
  });

  test('список не загрузился: причина и Retry', async ({ page }) => {
    const server = await stubServer(page, { documents: [documentOf()] });
    server.listStatus = 500;
    await open(page);
    await expect(
      page.getByRole('alert').filter({ hasText: "Couldn't load the data." }),
    ).toBeVisible();
    server.listStatus = 200;
    await page.getByRole('button', { name: 'Retry', exact: true }).click();
    await expect(row(page, 'ships.md')).toBeVisible();
  });
});

test.describe('US-62. Параметры разбиения', () => {
  test('AC-263 несохранённые правки подсвечены, как в настройках', async ({ page }) => {
    const server = await stubServer(page, {
      documents: [processing({ chunkCount: 120, vectorCount: 40 })],
    });
    await page.route(`${LIST}/chunking`, (route) => {
      server.chunking = route.request().postDataJSON();
      return route.fulfill(json(server.chunking));
    });
    await open(page);
    const size = page.getByLabel('Chunk size, tokens', { exact: true });
    const total = page.locator('#unsaved-count');
    await expect(size).toHaveValue('300');
    await expect(size).not.toHaveAttribute('data-changed');

    await size.fill('200');
    await expect(size).toHaveAttribute('data-changed');
    await expect(size).toHaveAccessibleDescription(/^Changed/);
    await expect(total).toHaveText('Unsaved changes: 1');

    // Список обновляется раз в секунду и правку не стирает.
    const calls = server.listCalls;
    await expect.poll(() => server.listCalls).toBeGreaterThan(calls + 1);
    await expect(size).toHaveValue('200');

    await size.fill('300');
    await expect(size).not.toHaveAttribute('data-changed');
    await expect(total).toBeEmpty();

    await size.fill('200');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('#chats-status')).toContainText('Saved.');
    await expect(size).not.toHaveAttribute('data-changed');
    await size.fill('250');
    await expect(page.locator('#chats-status')).toBeEmpty();
  });

  test('AC-263 сохранение, пометка у прежних документов и Process again', async ({ page }) => {
    const server = await stubServer(page, { documents: [documentOf()] });
    await page.route(`${LIST}/chunking`, (route) => {
      const values = route.request().postDataJSON();
      if (values.overlap > values.chunkSize / 2) {
        const body = JSON.parse(problem(400, 'VALIDATION_ERROR').body);
        return route.fulfill(json({ ...body, detail: 'Overlap is too large.' }, 400));
      }
      server.chunking = values;
      return route.fulfill(json(values));
    });
    await open(page);
    const [size, overlap] = [
      page.getByLabel('Chunk size, tokens', { exact: true }),
      page.getByLabel('Overlap, tokens', { exact: true }),
    ];
    await expect(size).toHaveValue('300');
    await expect(overlap).toHaveValue('50');
    await page.getByRole('button', { name: 'Help: Chunk size, tokens' }).click();
    await expect(page.getByRole('tooltip')).toContainText('The longest piece of text');

    await size.fill('200');
    await overlap.fill('150');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.locator('#chunking-error')).toHaveText('Overlap is too large.');
    await overlap.fill('40');
    await page.getByRole('button', { name: 'Save' }).click();

    await expect(page.locator('#chats-status')).toContainText('Saved.');
    await expect(row(page, 'ships.md')).toContainText('chunk size 300, overlap 50');
    await page.getByRole('button', { name: 'Process again: ships.md' }).click();
    await expect(row(page, 'ships.md')).toContainText('Processing');
    expect(server.processed).toEqual([id('a')]);
  });
});

test.describe('US-63. Чанки', () => {
  test('AC-264 текст и чанки с разделом, токенами и ключевыми словами', async ({ page }) => {
    await stubServer(page, { documents: [documentOf()] });
    await open(page);
    await page.getByRole('button', { name: 'ships.md', exact: true }).click();

    await expect(page.getByRole('heading', { name: 'ships.md' })).toBeFocused();
    await expect(page.getByRole('heading', { name: 'Chunks: 2' })).toBeVisible();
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
});
