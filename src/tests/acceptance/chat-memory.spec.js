// Приёмочные тесты интерфейса памяти чата, этап 3. Спецификация: docs/specs/web-chat.md.
// Изменять только по явному запросу инженера (DEV-03). Тесты добавлены с разрешения инженера 2026-12-10.
//
// Ответы сервера подменяются на уровне сети (TEST-05); хранилище разговора проверяется
// через API в chat-memory-api.test.js и chat-history-api.test.js.

import { test, expect } from '@playwright/test';
import {
  API_PATH,
  HISTORY_PATTERN,
  CONVERSATION_PATTERN,
  CONVERSATION_ID,
  MODEL_REPLY,
  PRIVACY_NOTE,
  feed,
  userMessages,
  systemMessages,
  problem,
  send,
  json,
  stubHistory,
  openWithStoredConversation,
  storedConversation,
  recordMessages,
} from './support/page.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test.describe('US-06. Разговор после обновления страницы', () => {
  test('AC-25 Разговор восстанавливается после обновления страницы', async ({ page }) => {
    let releaseHistory;
    const historyReleased = new Promise((resolve) => {
      releaseHistory = resolve;
    });
    await page.route(HISTORY_PATTERN, async (route) => {
      await historyReleased;
      await route.fulfill(
        json({
          messages: [
            { text: 'My name is Ann', reply: 'Nice to meet you, Ann!' },
            { text: 'I like tea', reply: 'Tea is a fine choice.' },
          ],
          truncated: false,
        }),
      );
    });

    await openWithStoredConversation(page);
    const loading = feed(page).getByText('Loading conversation…');
    try {
      await expect(loading).toBeVisible();
    } finally {
      releaseHistory();
    }

    await expect(userMessages(page)).toHaveText(['My name is Ann', 'I like tea']);
    await expect(systemMessages(page)).toHaveCount(2);
    await expect(systemMessages(page).first()).toContainText('Nice to meet you, Ann!');
    await expect(systemMessages(page).first().getByText('AI', { exact: true })).toBeVisible();
    await expect(loading).toHaveCount(0);

    const bodies = await recordMessages(page);
    await send(page, 'What is my name?');
    await expect(systemMessages(page)).toHaveCount(3);
    expect(bodies[0]).toMatchObject({ text: 'What is my name?', conversationId: CONVERSATION_ID });
  });

  test('AC-26 Новый чат удаляет разговор', async ({ page }) => {
    await stubHistory(page, [{ text: 'My name is Ann', reply: 'Nice to meet you, Ann!' }]);
    const deleted = [];
    await page.route(CONVERSATION_PATTERN, async (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      deleted.push(route.request().url());
      return route.fulfill({ status: 204 });
    });
    await openWithStoredConversation(page);
    await expect(userMessages(page)).toHaveCount(1);

    await page.getByRole('button', { name: 'New chat' }).click();

    await expect(feed(page)).toContainText('No messages yet. Say hello!');
    await expect(userMessages(page)).toHaveCount(0);
    expect(deleted).toEqual([expect.stringContaining(`/api/v1/conversations/${CONVERSATION_ID}`)]);
    expect(await storedConversation(page)).toBeNull();

    const bodies = await recordMessages(page);
    await send(page, 'What is my name?');
    await expect(systemMessages(page)).toHaveCount(1);
    expect(bodies[0]).toEqual(expect.not.objectContaining({ conversationId: expect.anything() }));
  });

  test('AC-26 Кнопка New chat недоступна, пока разговора нет', async ({ page }) => {
    await expect(page.getByRole('button', { name: 'New chat' })).toBeDisabled();
  });

  test('AC-27 Разговор истёк к моменту открытия страницы', async ({ page }) => {
    await page.route(HISTORY_PATTERN, (route) =>
      route.fulfill(problem(404, 'CONVERSATION_NOT_FOUND')),
    );

    await openWithStoredConversation(page);

    await expect(
      feed(page).getByText('Your previous conversation has expired. Start a new one below.'),
    ).toBeVisible();
    await expect(userMessages(page)).toHaveCount(0);
    expect(await storedConversation(page)).toBeNull();
  });

  test('AC-28 Разговор исчез во время отправки', async ({ page }) => {
    await stubHistory(page, [{ text: 'Hello', reply: MODEL_REPLY }]);
    await openWithStoredConversation(page);
    await expect(userMessages(page)).toHaveCount(1);

    const bodies = [];
    await page.route(`**${API_PATH}`, async (route) => {
      const body = route.request().postDataJSON();
      bodies.push(body);
      if (body.conversationId) return route.fulfill(problem(404, 'CONVERSATION_NOT_FOUND'));
      return route.fulfill(json({ reply: 'Fresh start', conversationId: 'b2'.repeat(32) }));
    });
    await send(page, 'Hello again');

    const message = userMessages(page).last();
    await expect(message).toContainText('Not sent');
    await expect(
      message.getByText('This conversation has expired. Press Retry to start a new chat.'),
    ).toBeVisible();

    await message.getByRole('button', { name: 'Retry' }).click();

    await expect(message).not.toContainText('Not sent');
    await expect(systemMessages(page).last()).toContainText('Fresh start');
    expect(bodies.at(-1)).toEqual(
      expect.not.objectContaining({ conversationId: expect.anything() }),
    );
    expect(await storedConversation(page)).toBe('b2'.repeat(32));
  });

  test('AC-30 Ошибка загрузки истории', async ({ page }) => {
    await page.route(HISTORY_PATTERN, (route) => route.fulfill(problem(503, 'INTERNAL_ERROR')));
    await openWithStoredConversation(page);

    await expect(feed(page).getByText("Couldn't load your conversation.")).toBeVisible();
    expect(await storedConversation(page)).toBe(CONVERSATION_ID);

    await page.unrouteAll();
    await stubHistory(page, [{ text: 'My name is Ann', reply: 'Nice to meet you, Ann!' }]);
    await feed(page).getByRole('button', { name: 'Retry' }).click();

    await expect(userMessages(page)).toHaveText(['My name is Ann']);
    await expect(feed(page).getByText("Couldn't load your conversation.")).toHaveCount(0);
  });

  test('AC-31 Хранилище браузера недоступно', async ({ browser }) => {
    const context = await browser.newContext();
    await context.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('Storage is disabled', 'SecurityError');
        },
      });
    });
    const page = await context.newPage();
    const historyRequests = [];
    page.on('request', (sent) => {
      if (sent.url().includes('/api/v1/conversations/')) historyRequests.push(sent.url());
    });
    await page.goto('/');
    const bodies = await recordMessages(page);

    await send(page, 'My name is Ann');
    await expect(systemMessages(page)).toHaveCount(1);
    await send(page, 'What is my name?');
    await expect(systemMessages(page)).toHaveCount(2);
    expect(bodies[1]).toMatchObject({ conversationId: CONVERSATION_ID });

    await page.reload();
    await expect(feed(page)).toContainText('No messages yet. Say hello!');
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(historyRequests).toEqual([]);
    await context.close();
  });

  test('AC-35 Показ длинной истории', async ({ page }) => {
    await stubHistory(page, [{ text: 'question 101', reply: 'Answer 101' }], true);

    await openWithStoredConversation(page);

    await expect(feed(page).getByText('Earlier messages are not shown.')).toBeVisible();
    await expect(userMessages(page)).toHaveText(['question 101']);
  });

  test('AC-36 Браузер отправляет сообщения разговора по очереди', async ({ page }) => {
    const bodies = [];
    let releaseFirst;
    const firstReleased = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    await page.route(`**${API_PATH}`, async (route) => {
      bodies.push(route.request().postDataJSON());
      if (bodies.length === 1) await firstReleased;
      await route.fulfill(
        json({ reply: `reply ${bodies.length}`, conversationId: CONVERSATION_ID }),
      );
    });

    await send(page, 'First');
    await send(page, 'Second');
    try {
      await expect(userMessages(page)).toHaveCount(2);
      // Пока первый ответ не пришёл, второе сообщение не уходит.
      await page.waitForTimeout(300);
      expect(bodies).toHaveLength(1);
    } finally {
      releaseFirst();
    }

    await expect(systemMessages(page)).toHaveCount(2);
    expect(bodies[0]).toEqual(expect.not.objectContaining({ conversationId: expect.anything() }));
    expect(bodies[1]).toMatchObject({ text: 'Second', conversationId: CONVERSATION_ID });
  });

  test('AC-37 Описание обработки данных внизу страницы', async ({ page }) => {
    const note = page.getByText(PRIVACY_NOTE, { exact: false });

    await expect(note).toBeVisible();
    await expect(note).toContainText('7 days');
    await expect(note).toContainText('New chat deletes them');
    await page.locator('html').evaluate((html) => html.setAttribute('data-theme', 'dark'));
    await expect(note).toBeVisible();
  });
});
