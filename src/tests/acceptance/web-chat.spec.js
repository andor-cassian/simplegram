// Приёмочные тесты интерфейса веб-чата. Спецификация: docs/specs/web-chat.md.
// Изменять только по явному запросу инженера (DEV-03). Изменения этапа 3 (ответ с conversationId,
// новый текст AC-20; тесты этапа 3 — в chat-memory.spec.js) разрешены инженером 2026-12-10.
//
// Локальный сервер запускается без Workers AI (wrangler dev --local), поэтому ответ модели
// в этих тестах подменяется на уровне сети (TEST-05). Серверная часть критериев этапа 2
// проверяется через API воркера в web-chat-api.test.js.

import { test, expect } from '@playwright/test';
import {
  API_PATH,
  THEME_KEY,
  CONVERSATION_ID,
  MODEL_REPLY,
  AI_NOTICE,
  messageInput,
  sendButton,
  feed,
  userMessages,
  systemMessages,
  themeToggle,
  currentTheme,
  stubModelReply,
  stubProblem,
  send,
} from './support/page.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test.describe('US-01. Отправка сообщения', () => {
  test('AC-01 Отправка сообщения клавишей Enter', async ({ page }) => {
    await stubModelReply(page);
    await send(page, 'Hello');

    await expect(userMessages(page).last()).toHaveText('Hello');
    await expect(messageInput(page)).toHaveValue('');
    await expect(messageInput(page)).toBeFocused();
    await expect(systemMessages(page).last()).toContainText(MODEL_REPLY);
  });

  test('AC-02 Отправка сообщения кнопкой Send', async ({ page }) => {
    await stubModelReply(page);
    await messageInput(page).fill('Hi there');
    await sendButton(page).click();

    await expect(userMessages(page).last()).toHaveText('Hi there');
    await expect(systemMessages(page).last()).toContainText(MODEL_REPLY);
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

  // Этап 5 (docs/specs/tokens.md): лимит страницы — 400 токенов × 3 = 1 200 символов; сервер
  // отклоняет текст длиннее схемы (2 000 символов) или лимита в токенах (AC-57). Изменено с разрешения
  // инженера 2026-12-14.
  test('AC-05 Слишком длинное сообщение', async ({ page, request }) => {
    const tooLong = 'a'.repeat(1201);
    await messageInput(page).fill(tooLong);

    await expect(page.getByText('1201 / 1200')).toBeVisible();
    await expect(sendButton(page)).toBeDisabled();
    await messageInput(page).press('Enter');
    await expect(userMessages(page)).toHaveCount(0);
    await expect(messageInput(page)).toHaveValue(tooLong);

    const response = await request.post(API_PATH, { data: { text: 'a'.repeat(2001) } });
    expect(response.status()).toBe(400);
    expect((await response.json()).code).toBe('VALIDATION_ERROR');
  });
});

test.describe('US-02. Ответ системы', () => {
  test('AC-06 Нет сети', async ({ page, context }) => {
    await context.setOffline(true);
    await send(page, 'Hello');

    const message = userMessages(page).last();
    await expect(message).toContainText('Hello');
    await expect(message).toContainText('Not sent');
    await expect(page.getByText(/You're offline/)).toBeVisible();

    await context.setOffline(false);
    // Подмена ответа ставится только при восстановленной сети: page.route срабатывает и офлайн.
    await stubModelReply(page);
    await message.getByRole('button', { name: 'Retry' }).click();

    await expect(message).not.toContainText('Not sent');
    await expect(systemMessages(page).last()).toContainText(MODEL_REPLY);
  });

  test('AC-07 Ошибка сервера', async ({ page }) => {
    await stubModelReply(page);
    await send(page, 'Earlier');
    await expect(systemMessages(page)).toHaveCount(1);

    await page.unrouteAll();
    await stubProblem(page, 500, 'INTERNAL_ERROR');
    await send(page, 'Hello');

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

    await stubModelReply(page);
    await send(page, html);

    await expect(userMessages(page).last()).toHaveText(html);
    await expect(systemMessages(page).last()).toContainText(MODEL_REPLY);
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

test.describe('US-04. Ответ модели', () => {
  test('AC-14 Ответ модели помечен как ответ ИИ', async ({ page }) => {
    await stubModelReply(page);
    await send(page, 'Hello');

    const reply = systemMessages(page).last();
    await expect(reply).toContainText(MODEL_REPLY);
    await expect(reply.getByText('AI', { exact: true })).toBeVisible();
    // Экранный диктор читает метку как «AI reply»: видимая метка скрыта от него,
    // а для него есть визуально скрытый текст.
    await expect(reply.getByText('AI', { exact: true })).toHaveAttribute('aria-hidden', 'true');
    await expect(reply).toContainText('AI reply');
  });

  test('AC-15 Ожидание ответа', async ({ page }) => {
    let releaseReply;
    const replyReleased = new Promise((resolve) => {
      releaseReply = resolve;
    });
    await page.route(`**${API_PATH}`, async (route) => {
      await replyReleased;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ reply: MODEL_REPLY, conversationId: CONVERSATION_ID }),
      });
    });

    await send(page, 'Hello');

    const typing = feed(page).getByText('AI is typing…');
    try {
      await expect(typing).toBeVisible();
      await expect(messageInput(page)).toBeEditable();
    } finally {
      // Ответ отпускается и при упавшей проверке, иначе браузер ждёт его вечно.
      releaseReply();
    }
    await expect(systemMessages(page).last()).toContainText(MODEL_REPLY);
    await expect(typing).toHaveCount(0);
  });

  test('AC-16 Слишком частые сообщения', async ({ page }) => {
    await stubProblem(page, 429, 'RATE_LIMITED', { 'Retry-After': '60' });
    await send(page, 'Hello');

    const message = userMessages(page).last();
    await expect(message).toContainText('Not sent');
    await expect(
      message.getByText('Too many messages. Wait a minute and press Retry.'),
    ).toBeVisible();
    await expect(message.getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(systemMessages(page)).toHaveCount(0);
  });

  test('AC-17 Модель недоступна', async ({ page }) => {
    await stubProblem(page, 503, 'MODEL_UNAVAILABLE');
    await send(page, 'Hello');

    const message = userMessages(page).last();
    await expect(message).toContainText('Not sent');
    await expect(
      message.getByText(
        'The AI assistant is unavailable right now. Your message is kept, try again later.',
      ),
    ).toBeVisible();
    await expect(message.getByRole('button', { name: 'Retry' })).toBeVisible();
  });

  test('AC-18 Ответ модели не по схеме', async ({ page }) => {
    await stubProblem(page, 502, 'MODEL_BAD_OUTPUT');
    await send(page, 'Hello');

    const message = userMessages(page).last();
    await expect(message).toContainText('Not sent');
    await expect(message.getByText(/Something went wrong on our side/)).toBeVisible();
    await expect(message.getByRole('button', { name: 'Retry' })).toBeVisible();
    await expect(systemMessages(page)).toHaveCount(0);
  });

  test('AC-19 HTML в ответе модели', async ({ page }) => {
    let hasDialog = false;
    page.on('dialog', async (dialog) => {
      hasDialog = true;
      await dialog.dismiss();
    });
    const htmlReply = '<img src=x onerror=alert(1)> done';

    await stubModelReply(page, htmlReply);
    await send(page, 'Hello');

    await expect(systemMessages(page).last()).toContainText(htmlReply);
    await expect(feed(page).locator('img')).toHaveCount(0);
    expect(hasDialog).toBe(false);
  });

  test('AC-20 Уведомление об ИИ и памяти', async ({ page }) => {
    await expect(page.getByText(AI_NOTICE)).toBeVisible();
  });
});
