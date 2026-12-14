// Приёмочные тесты интерфейса этапа 5: лимиты памяти в токенах.
// Спецификация: docs/specs/tokens.md. Изменять только по явному запросу инженера (DEV-03).
// Тесты добавлены с разрешения инженера 2026-12-14.

import { test, expect } from '@playwright/test';
import { API_PATH, feed, messageInput, sendButton, send, userMessages } from './support/page.js';
import {
  ADMIN_PATH,
  adminState,
  stubAdmin,
  stubPublicSettings,
  field,
  promptGroup,
  saveButton,
} from './support/admin-page.js';
import { emojiTokens } from './support/tokens.js';

const TOO_LONG_DETAIL =
  'Message is too long for the assistant: about 1200 tokens, the limit is 400. Please shorten it.';

test.describe('US-12. Параметры памяти в токенах', () => {
  test('AC-52 Админка показывает параметры в токенах', async ({ page }) => {
    await stubAdmin(page);
    await page.goto(ADMIN_PATH);

    await expect(field(page, 'Prompt budget, tokens')).toHaveValue('8000');
    await expect(field(page, 'Window, tokens')).toHaveValue('4000');
    await expect(field(page, 'Window after fold, tokens')).toHaveValue('2000');
    await expect(field(page, 'Summary length, tokens')).toHaveValue('500');
    await expect(field(page, 'Message length, tokens')).toHaveValue('400');
    await expect(page.getByText('2000–12000', { exact: true })).toBeVisible();
    await expect(page.getByText('150–1000', { exact: true })).toBeVisible();
    await expect(page.getByLabel('Summary max_tokens')).toHaveCount(0);
  });

  test('AC-62 Длина промптов в токенах', async ({ page }) => {
    const state = adminState();
    await stubAdmin(page, {
      state,
      onSave: (body) => ({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...state,
          version: body.version + 1,
          values: body.values,
          prompts: body.prompts,
          promptTokens: { ...state.promptTokens, system: 1265 },
        }),
      }),
    });
    await page.goto(ADMIN_PATH);

    const system = promptGroup(page, 'System prompt');
    await expect(system.getByText('265 tokens', { exact: true })).toBeVisible();
    const cost = page.getByText(/neurons per message/);
    const costBefore = await cost.textContent();

    await field(page, 'System prompt').fill(
      `You are the simplegram assistant. ${'x'.repeat(4000)}`,
    );
    await saveButton(page).click();

    await expect(system.getByText('1265 tokens', { exact: true })).toBeVisible();
    await expect(cost).not.toHaveText(costBefore);
  });

  test('AC-62 Длины промптов — оценка, если токенизатор не загрузился', async ({ page }) => {
    await stubAdmin(page, {
      state: adminState({
        promptTokens: { exact: false, system: 280, summarize: 250, compact: 270 },
      }),
    });
    await page.goto(ADMIN_PATH);

    await expect(
      promptGroup(page, 'System prompt').getByText('≈ 280 tokens', { exact: true }),
    ).toBeVisible();
  });
});

test.describe('US-13. Длина сообщения в токенах', () => {
  test('AC-58 Лимит символов на странице выводится из лимита токенов', async ({ page }) => {
    await stubPublicSettings(page, {
      maxMessageLength: 1200,
      maxMessageTokens: 400,
      retentionDays: 7,
    });
    await page.goto('/');

    await messageInput(page).fill('a'.repeat(1200));

    await expect(page.getByText('1200 / 1200')).toBeVisible();
    await expect(sendButton(page)).toBeEnabled();
  });

  test('AC-57 Сообщение длиннее лимита в токенах', async ({ page }) => {
    await page.route(`**${API_PATH}`, (route) =>
      route.fulfill({
        status: 400,
        contentType: 'application/problem+json',
        body: JSON.stringify({
          type: '/problems/validation-error',
          title: 'VALIDATION_ERROR',
          status: 400,
          code: 'VALIDATION_ERROR',
          detail: TOO_LONG_DETAIL,
        }),
      }),
    );
    await page.goto('/');

    await send(page, emojiTokens(1200));

    const message = userMessages(page).last();
    await expect(message).toContainText('Not sent');
    await expect(feed(page).getByText(TOO_LONG_DETAIL)).toBeVisible();
  });
});
