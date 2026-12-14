// Приёмочные тесты страницы админки и действующих настроек на странице чата, этап 4.
// Спецификация: docs/specs/admin.md. Изменять только по явному запросу инженера (DEV-03).
// Тесты добавлены с разрешения инженера 2026-12-10. Этап 5 (docs/specs/tokens.md): поля памяти
// в токенах, лимит страницы = лимит в токенах × 3 — изменено с разрешения инженера 2026-12-14.

import { test, expect } from '@playwright/test';
import { AI_NOTICE, messageInput, sendButton, problem } from './support/page.js';
import {
  ADMIN_PATH,
  ADMIN_API,
  PUBLIC_SETTINGS_API,
  adminState,
  stubAdmin,
  stubAdminProblem,
  stubPublicSettings,
  field,
  promptGroup,
  saveButton,
} from './support/admin-page.js';

test.describe('US-08. Админка показывает параметры и промпты', () => {
  test('AC-38 Админка показывает параметры и промпты', async ({ page }) => {
    await stubAdmin(page);
    await page.goto(ADMIN_PATH);

    await expect(field(page, 'Window, tokens')).toHaveValue('4000');
    await expect(page.getByText('500–8000', { exact: true })).toBeVisible();
    await expect(field(page, 'Reply temperature')).toHaveValue('0.3');
    await expect(field(page, 'Retention, days')).toHaveValue('7');
    await expect(field(page, 'System prompt')).toHaveValue('You are the simplegram assistant.');
    await expect(field(page, 'Compact prompt')).toHaveValue(
      'Compress everything into one summary.',
    );
    await expect(page.getByText('10 messages per 60 s per IP')).toBeVisible();
    await expect(page.getByText('@cf/meta/llama-4-scout-17b-16e-instruct')).toBeVisible();
    await expect(page.getByText(/neurons per message/)).toBeVisible();
  });

  test('AC-48 Настройки не загрузились', async ({ page }) => {
    await page.route(ADMIN_API, (route) => route.fulfill(problem(503, 'SETTINGS_UNAVAILABLE')));
    await page.goto(ADMIN_PATH);

    await expect(page.getByText("Couldn't load settings.")).toBeVisible();
    await page.unrouteAll();
    await stubAdmin(page);
    await page.getByRole('button', { name: 'Retry' }).click();

    await expect(field(page, 'Window, tokens')).toHaveValue('4000');
    await expect(page.getByText("Couldn't load settings.")).toHaveCount(0);
  });

  test('AC-38 Промпт с HTML показан как текст (TM-021)', async ({ page }) => {
    const html = '<img src=x onerror="document.title=1">';
    await stubAdmin(page, {
      state: adminState({
        prompts: { system: html, summarize: 's', compact: 'c' },
        changes: [
          {
            version: 1,
            changedAt: '2026-12-10T10:00:00Z',
            fields: [{ field: 'prompts.system', from: 'old', to: html }],
          },
        ],
      }),
    });
    await page.goto(ADMIN_PATH);

    await expect(field(page, 'System prompt')).toHaveValue(html);
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
    await expect(page).not.toHaveTitle('1');
  });
});

test.describe('US-09. Сохранение параметров', () => {
  test('AC-39 Сохранение параметров', async ({ page }) => {
    const saved = await stubAdmin(page);
    await page.goto(ADMIN_PATH);

    await field(page, 'Window, tokens').fill('3000');
    await field(page, 'Window after fold, tokens').fill('1500');
    await saveButton(page).click();

    await expect(page.getByText('Saved. New messages use these settings.')).toBeVisible();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      version: 0,
      values: { windowMaxTokens: 3000, windowAfterFoldTokens: 1500 },
    });
  });

  test('AC-40 Значение вне границ', async ({ page }) => {
    await stubAdmin(page, {
      onSave: () =>
        stubAdminProblem(400, 'VALIDATION_ERROR', {
          field: 'values.windowMaxTokens',
          detail: 'Window must be from 500 to 8000 tokens.',
        }),
    });
    await page.goto(ADMIN_PATH);

    await field(page, 'Reply temperature').fill('0.5');
    await field(page, 'Window, tokens').fill('50000');
    await saveButton(page).click();

    await expect(page.getByText('Window must be from 500 to 8000 tokens.')).toBeVisible();
    await expect(field(page, 'Window, tokens')).toHaveAttribute('aria-invalid', 'true');
    await expect(field(page, 'Reply temperature')).toHaveValue('0.5');
  });

  test('AC-42 Настройки изменили в другой вкладке', async ({ page }) => {
    await stubAdmin(page, { onSave: () => problem(409, 'SETTINGS_CONFLICT') });
    await page.goto(ADMIN_PATH);

    await field(page, 'Window, tokens').fill('3000');
    await saveButton(page).click();

    await expect(
      page.getByText('Settings were changed in another tab. Reload to see them.'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  });

  test('AC-49 Сохранение не удалось', async ({ page }) => {
    await stubAdmin(page, { onSave: () => problem(503, 'SETTINGS_UNAVAILABLE') });
    await page.goto(ADMIN_PATH);

    await field(page, 'System prompt').fill('Be brief.');
    await saveButton(page).click();

    await expect(
      page.getByText("Couldn't save. Your changes are kept, press Save to try again."),
    ).toBeVisible();
    await expect(field(page, 'System prompt')).toHaveValue('Be brief.');
  });

  test('AC-50 Слишком частые сохранения', async ({ page }) => {
    await stubAdmin(page, { onSave: () => problem(429, 'RATE_LIMITED') });
    await page.goto(ADMIN_PATH);

    await saveButton(page).click();

    await expect(page.getByText('Too many saves. Wait a minute and try again.')).toBeVisible();
  });
});

test.describe('US-10. Промпты', () => {
  test('AC-44 Сброс промпта к версии из репозитория', async ({ page }) => {
    const saved = await stubAdmin(page, {
      state: adminState({
        prompts: { system: 'Answer like a pirate.', summarize: 's', compact: 'c' },
      }),
    });
    await page.goto(ADMIN_PATH);

    await promptGroup(page, 'System prompt')
      .getByRole('button', { name: 'Reset to default' })
      .click();
    await expect(field(page, 'System prompt')).toHaveValue('You are the simplegram assistant.');
    await saveButton(page).click();

    await expect(page.getByText('Saved. New messages use these settings.')).toBeVisible();
    expect(saved[0].prompts.system).toBe('You are the simplegram assistant.');
  });

  test('AC-45 Журнал изменений', async ({ page }) => {
    await stubAdmin(page, {
      state: adminState({
        version: 1,
        changes: [
          {
            version: 1,
            changedAt: '2026-12-10T10:00:00Z',
            fields: [
              { field: 'values.windowMaxTokens', from: 4000, to: 3000 },
              { field: 'prompts.summarize', from: 'Old summary prompt.', to: 'New one.' },
            ],
          },
        ],
      }),
    });
    await page.goto(ADMIN_PATH);

    const changes = page.getByRole('region', { name: 'Recent changes' });
    await expect(changes.getByText('Window: 4000 → 3000')).toBeVisible();
    await expect(changes.getByText('Summarize prompt changed')).toBeVisible();
    await expect(changes.getByText('Old summary prompt.')).toBeAttached();
  });
});

test.describe('US-11. Действующие настройки на странице чата', () => {
  test('AC-46 Длина сообщения из настроек', async ({ page }) => {
    await stubPublicSettings(page, {
      maxMessageLength: 1500,
      maxMessageTokens: 500,
      retentionDays: 7,
    });
    await page.goto('/');

    await messageInput(page).fill('a'.repeat(1200));

    await expect(page.getByText('1200 / 1500')).toBeVisible();
    await expect(sendButton(page)).toBeEnabled();
  });

  test('AC-47 Срок хранения в уведомлениях', async ({ page }) => {
    await stubPublicSettings(page, {
      maxMessageLength: 1200,
      maxMessageTokens: 400,
      retentionDays: 3,
    });
    await page.goto('/');

    await expect(
      page.getByText('This chat remembers your conversation for 3 days.', { exact: false }),
    ).toBeVisible();
    await expect(page.getByText(/stored on Cloudflare for up to 3 days/)).toBeVisible();
  });

  test('AC-51 Чат не смог узнать настройки', async ({ page }) => {
    await page.route(PUBLIC_SETTINGS_API, (route) => route.fulfill(problem(500, 'INTERNAL_ERROR')));
    await page.goto('/');
    await messageInput(page).fill('Hello');

    await expect(page.getByText('5 / 1200')).toBeVisible();
    await expect(page.getByText(AI_NOTICE)).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });
});
