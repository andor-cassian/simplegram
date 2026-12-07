// Приёмочные тесты веб-чата, этап 1. Спецификация: docs/specs/web-chat.md.
// Изменять только по явному запросу инженера (DEV-03).

import { test, expect } from '@playwright/test';

const API_PATH = '/api/v1/messages';
const THEME_KEY = 'simplegram.theme';

const messageInput = (page) => page.getByRole('textbox', { name: 'Message' });
const sendButton = (page) => page.getByRole('button', { name: 'Send' });
const feed = (page) => page.getByRole('log', { name: 'Messages' });
const userMessages = (page) => feed(page).locator('[data-author="user"]');
const systemMessages = (page) => feed(page).locator('[data-author="system"]');
const themeToggle = (page) => page.getByRole('button', { name: /Switch to (dark|light) theme/ });
const currentTheme = (page) => page.locator('html').getAttribute('data-theme');

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test.describe('US-01. Отправка сообщения', () => {
  test('AC-01 Отправка сообщения клавишей Enter', async ({ page }) => {
    await messageInput(page).fill('Hello');
    await messageInput(page).press('Enter');

    await expect(userMessages(page).last()).toHaveText('Hello');
    await expect(messageInput(page)).toHaveValue('');
    await expect(messageInput(page)).toBeFocused();
    await expect(systemMessages(page).last()).toHaveText('Received');
  });

  test('AC-02 Отправка сообщения кнопкой Send', async ({ page }) => {
    await messageInput(page).fill('Hi there');
    await sendButton(page).click();

    await expect(userMessages(page).last()).toHaveText('Hi there');
    await expect(systemMessages(page).last()).toHaveText('Received');
  });

  test('AC-03 Перенос строки', async ({ page }) => {
    await messageInput(page).fill('line 1');
    await messageInput(page).press('Shift+Enter');
    await messageInput(page).pressSequentially('line 2');

    await expect(userMessages(page)).toHaveCount(0);
    await expect(messageInput(page)).toHaveValue('line 1\nline 2');
  });

  test('AC-04 Пустое сообщение', async ({ page, request }) => {
    let requestCount = 0;
    page.on('request', (sent) => {
      if (sent.url().endsWith(API_PATH)) requestCount += 1;
    });

    await messageInput(page).fill('   ');
    await messageInput(page).press('Enter');

    await expect(userMessages(page)).toHaveCount(0);
    expect(requestCount).toBe(0);

    const response = await request.post(API_PATH, { data: { text: '   ' } });
    expect(response.status()).toBe(400);
    expect((await response.json()).code).toBe('VALIDATION_ERROR');
  });

  test('AC-05 Слишком длинное сообщение', async ({ page, request }) => {
    const tooLong = 'a'.repeat(1001);
    await messageInput(page).fill(tooLong);

    await expect(page.getByText('1001 / 1000')).toBeVisible();
    await expect(sendButton(page)).toBeDisabled();
    await messageInput(page).press('Enter');
    await expect(userMessages(page)).toHaveCount(0);
    await expect(messageInput(page)).toHaveValue(tooLong);

    const response = await request.post(API_PATH, { data: { text: tooLong } });
    expect(response.status()).toBe(400);
    expect((await response.json()).code).toBe('VALIDATION_ERROR');
  });
});

test.describe('US-02. Ответ системы', () => {
  test('AC-06 Нет сети', async ({ page, context }) => {
    await context.setOffline(true);
    await messageInput(page).fill('Hello');
    await messageInput(page).press('Enter');

    const message = userMessages(page).last();
    await expect(message).toContainText('Hello');
    await expect(message).toContainText('Not sent');
    await expect(page.getByText(/You're offline/)).toBeVisible();

    await context.setOffline(false);
    await message.getByRole('button', { name: 'Retry' }).click();

    await expect(message).not.toContainText('Not sent');
    await expect(systemMessages(page).last()).toHaveText('Received');
  });

  test('AC-07 Ошибка сервера', async ({ page }) => {
    await messageInput(page).fill('Earlier');
    await messageInput(page).press('Enter');
    await expect(systemMessages(page)).toHaveCount(1);

    await page.route(`**${API_PATH}`, (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/problem+json',
        body: JSON.stringify({
          type: '/problems/internal-error',
          title: 'Internal error',
          status: 500,
          code: 'INTERNAL_ERROR',
        }),
      }),
    );
    await messageInput(page).fill('Hello');
    await messageInput(page).press('Enter');

    const message = userMessages(page).last();
    await expect(message).toContainText('Not sent');
    await expect(message.getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(page.getByText(/Something went wrong on our side/)).toBeVisible();
    await expect(userMessages(page).first()).toHaveText('Earlier');
    await expect(systemMessages(page)).toHaveCount(1);
  });

  test('AC-11 Текст с HTML', async ({ page }) => {
    let hasDialog = false;
    page.on('dialog', async (dialog) => {
      hasDialog = true;
      await dialog.dismiss();
    });
    const html = '<b>bold</b><script>alert(1)</script>';

    await messageInput(page).fill(html);
    await messageInput(page).press('Enter');

    await expect(userMessages(page).last()).toHaveText(html);
    await expect(systemMessages(page).last()).toHaveText('Received');
    await expect(feed(page).locator('b, script')).toHaveCount(0);
    expect(hasDialog).toBe(false);
  });
});

test.describe('US-03. Тема', () => {
  test('AC-08 Переключение темы', async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: 'light' });
    const page = await context.newPage();
    await page.goto('/');
    expect(await currentTheme(page)).toBe('light');

    await themeToggle(page).click();
    expect(await currentTheme(page)).toBe('dark');
    await expect(themeToggle(page)).toHaveAccessibleName('Switch to light theme');

    await page.reload();
    expect(await currentTheme(page)).toBe('dark');
    await context.close();
  });

  test('AC-09 Тема по умолчанию', async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: 'dark' });
    const page = await context.newPage();
    // Тема должна быть выставлена до первой отрисовки, то есть уже к DOMContentLoaded.
    await page.goto('/', { waitUntil: 'domcontentloaded' });
    expect(await currentTheme(page)).toBe('dark');
    await context.close();
  });

  test('AC-12 Хранилище браузера недоступно', async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: 'light' });
    await context.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('Storage is disabled', 'SecurityError');
        },
      });
    });
    const page = await context.newPage();
    await page.goto('/');

    await themeToggle(page).click();
    expect(await currentTheme(page)).toBe('dark');

    await page.reload();
    expect(await currentTheme(page)).toBe('light');
    await context.close();
  });

  test('AC-13 Испорченное значение темы', async ({ browser }) => {
    const context = await browser.newContext({ colorScheme: 'dark' });
    await context.addInitScript((key) => window.localStorage.setItem(key, 'purple'), THEME_KEY);
    const page = await context.newPage();
    await page.goto('/');

    expect(await currentTheme(page)).toBe('dark');
    await expect(page.getByRole('alert')).toHaveCount(0);
    await context.close();
  });
});

test('AC-10 Пустой чат', async ({ page }) => {
  await expect(feed(page)).toContainText('No messages yet. Say hello!');
  await expect(messageInput(page)).toBeFocused();
});
