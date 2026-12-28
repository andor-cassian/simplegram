// Приёмочные тесты вкладок чатов на странице. Спецификация: docs/specs/chat-tabs.md.
// Изменять только по явному запросу инженера (DEV-03). Добавлены с разрешения инженера 2026-12-28.
//
// Модель в локальном сервере отключена: сервер чатов подменяется на уровне сети (TEST-05).

import { test, expect } from '@playwright/test';
import {
  API_PATH,
  HISTORY_PATTERN,
  feed,
  json,
  messageInput,
  problem,
  send,
  stubMe,
  systemMessages,
  userMessages,
} from './support/page.js';

const LIST_PATTERN = '**/api/v1/conversations';
const [ANN, VENATOR, SHIPS, FRESH] = ['a1', 'b2', 'c3', 'd4'].map((pair) => pair.repeat(32));
const LONG_QUESTION = 'How long is the Venator and how many people does it need to fly?';
const CHATS = [
  { id: ANN, title: 'My name is Ann', model: 'GPT-OSS' },
  { id: VENATOR, title: LONG_QUESTION, model: 'Llama 4' },
  { id: SHIPS, title: 'List the ships', model: 'Llama 4' },
];

const tabBar = (page) => page.getByRole('navigation', { name: 'Chats' });
const tabs = (page) => tabBar(page).locator('.chat-tab__open');
const tab = (page, text) => tabs(page).filter({ hasText: text });
const selectedTab = (page) => tabBar(page).locator('[aria-current="true"]');
const addButton = (page) => page.getByRole('button', { name: 'New chat', exact: true });
const closeButton = (page, text) =>
  tabBar(page).getByRole('button', { name: new RegExp(`^Close chat: .*${text}`) });
const dialog = (page) => page.getByRole('dialog', { name: 'Close this chat?' });

// Сервер с открытыми чатами: помнит закрытые и записывает отправленные сообщения.
async function openWithChats(page, chats, { onMessage } = {}) {
  const server = { open: [...chats], closed: [], bodies: [] };
  await page.route(LIST_PATTERN, (route) =>
    route.fulfill(json({ conversations: server.open, newConversationModel: 'Llama 4' })),
  );
  await page.route(HISTORY_PATTERN, (route) => {
    const id = route.request().url().split('/').at(-2);
    const { title } = chats.find((chat) => chat.id === id);
    return route.fulfill(
      json({ messages: [{ text: title, reply: `Reply to: ${title}` }], truncated: false }),
    );
  });
  await page.route(`${LIST_PATTERN}/*/close`, (route) => {
    const id = route.request().url().split('/').at(-2);
    server.closed.push(id);
    server.open = server.open.filter((chat) => chat.id !== id);
    return route.fulfill({ status: 204 });
  });
  await page.route(`**${API_PATH}`, async (route) => {
    const body = route.request().postDataJSON();
    server.bodies.push(body);
    if (onMessage) await onMessage(route, body);
    else {
      const conversationId = body.conversationId ?? FRESH;
      await route.fulfill(json({ reply: `Answer: ${body.text}`, conversationId }));
    }
  });
  await stubMe(page, { conversationId: chats.at(-1)?.id ?? null });
  await page.goto('/');
  await expect(tabBar(page)).toBeVisible();
  return server;
}

test.describe('US-69. Чаты вкладками', () => {
  test('AC-282, AC-283 две вкладки, выбран последний чат, переключение', async ({ page }) => {
    await openWithChats(page, CHATS.slice(0, 2));

    await expect(tabs(page)).toHaveCount(2);
    await expect(addButton(page)).toBeVisible();
    await expect(selectedTab(page)).toContainText('Venator');
    await expect(userMessages(page)).toHaveText([LONG_QUESTION]);

    await tab(page, 'My name is Ann').click();
    await expect(selectedTab(page)).toContainText('My name is Ann');
    await expect(userMessages(page)).toHaveText(['My name is Ann']);
  });

  test('AC-284 длинное название обрезано, полное — при наведении', async ({ page }) => {
    await openWithChats(page, CHATS.slice(0, 2));

    const long = tab(page, 'Venator');
    await expect(long).toHaveAttribute('title', `Llama 4 · ${LONG_QUESTION}`);
    await expect(long).toHaveCSS('text-overflow', 'ellipsis');
    expect(await long.evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
  });

  test('AC-285 «+» начинает отдельный чат', async ({ page }) => {
    const server = await openWithChats(page, CHATS.slice(0, 1));

    await addButton(page).click();
    await expect(selectedTab(page)).toHaveText(/Llama 4 · New chat/);
    await expect(messageInput(page)).toBeFocused();
    await expect(feed(page)).toContainText('No messages yet. Say hello!');
    await send(page, 'How big is the Falcon?');

    await expect(systemMessages(page)).toHaveCount(1);
    await expect(selectedTab(page)).toContainText('Llama 4 · How big is the Falcon?');
    expect(server.bodies[0].conversationId).toBeUndefined();
    await send(page, 'And its crew?');
    await expect(systemMessages(page)).toHaveCount(2);
    expect(server.bodies[1].conversationId).toBe(FRESH);
    await tab(page, 'My name is Ann').click();
    await expect(userMessages(page)).toHaveText(['My name is Ann']);
  });

  test('AC-286 при трёх вкладках «+» нет', async ({ page }) => {
    await openWithChats(page, CHATS);

    await expect(tabs(page)).toHaveCount(3);
    await expect(addButton(page)).toHaveCount(0);
  });

  test('AC-287 предел на сервере: сообщение остаётся, Retry после закрытия', async ({ page }) => {
    const server = await openWithChats(page, [], {
      onMessage: (route, { text }) =>
        server.open.length >= 3
          ? route.fulfill(problem(409, 'CHAT_LIMIT_REACHED'))
          : route.fulfill(json({ reply: `Answer: ${text}`, conversationId: FRESH })),
    });
    // Тем временем три чата открыты на другом устройстве.
    server.open = [...CHATS];
    await send(page, 'Fourth chat');

    await expect(userMessages(page)).toContainText('You already have 3 open chats');
    await closeButton(page, 'My name is Ann').click();
    await dialog(page).getByRole('button', { name: 'Close chat' }).click();
    await expect(tab(page, 'My name is Ann')).toHaveCount(0);
    await userMessages(page).getByRole('button', { name: 'Retry' }).click();
    await expect(systemMessages(page)).toContainText('Answer: Fourth chat');
  });

  test('AC-288 ответ приходит в свою вкладку, у неё точка', async ({ page }) => {
    let release;
    const isReleased = new Promise((resolve) => {
      release = resolve;
    });
    await openWithChats(page, CHATS.slice(0, 2), {
      onMessage: async (route, { conversationId }) => {
        await isReleased;
        await route.fulfill(json({ reply: 'Late reply', conversationId }));
      },
    });
    await expect(userMessages(page)).toHaveCount(1);
    await send(page, 'Slow question');
    await tab(page, 'My name is Ann').click();
    await expect(userMessages(page)).toHaveText(['My name is Ann']);
    release();

    await expect(tab(page, 'Venator')).toHaveAccessibleName(/^New reply:/);
    await expect(feed(page)).not.toContainText('Late reply');
    await tab(page, 'Venator').click();
    await expect(systemMessages(page).last()).toContainText('Late reply');
    await expect(tab(page, 'Venator')).toHaveAccessibleName(/^Llama 4/);
  });

  test('AC-289 набранный текст остаётся в своей вкладке', async ({ page }) => {
    await openWithChats(page, CHATS.slice(0, 2));

    await messageInput(page).fill('Not sent yet');
    await tab(page, 'My name is Ann').click();
    await expect(messageInput(page)).toHaveValue('');
    await tab(page, 'Venator').click();
    await expect(messageInput(page)).toHaveValue('Not sent yet');
  });

  test('AC-290 список не загрузился: Retry, новый чат не создаётся', async ({ page }) => {
    const sent = [];
    page.on('request', (request) => {
      if (request.url().endsWith(API_PATH)) sent.push(request.url());
    });
    await page.route(LIST_PATTERN, (route) => route.fulfill(problem(500, 'INTERNAL_ERROR')));
    await page.goto('/');

    await expect(feed(page).getByText("Couldn't load your conversation.")).toBeVisible();
    await send(page, 'Hello');
    await expect(userMessages(page).getByRole('button', { name: 'Retry' })).toBeVisible();
    expect(sent).toEqual([]);

    await page.unroute(LIST_PATTERN);
    await feed(page).getByRole('button', { name: 'Retry' }).first().click();
    await expect(tabs(page)).toHaveCount(1);
  });
});

test.describe('US-70. Закрытие чата', () => {
  test('AC-291 закрытый чат исчезает и не возвращается', async ({ page }) => {
    const server = await openWithChats(page, CHATS);

    await closeButton(page, 'Venator').click();
    await expect(dialog(page)).toContainText("You won't be able to open it again");
    await dialog(page).getByRole('button', { name: 'Close chat' }).click();

    await expect(tabs(page)).toHaveCount(2);
    await expect(addButton(page)).toBeVisible();
    expect(server.closed).toEqual([VENATOR]);
    await page.reload();
    await expect(tabs(page)).toHaveCount(2);
    await expect(tab(page, 'Venator')).toHaveCount(0);
  });

  test('AC-292 Cancel и Esc оставляют чат, фокус на «×»', async ({ page }) => {
    const server = await openWithChats(page, CHATS);

    await closeButton(page, 'Venator').click();
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(closeButton(page, 'Venator')).toBeFocused();

    await closeButton(page, 'Venator').click();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(closeButton(page, 'Venator')).toBeFocused();
    await expect(tabs(page)).toHaveCount(3);
    expect(server.closed).toEqual([]);
  });

  test('AC-293 пустая вкладка закрывается без вопроса', async ({ page }) => {
    const server = await openWithChats(page, CHATS.slice(0, 1));

    await addButton(page).click();
    await closeButton(page, 'New chat').click();

    await expect(dialog(page)).toBeHidden();
    await expect(tabs(page)).toHaveCount(1);
    await expect(selectedTab(page)).toContainText('My name is Ann');
    expect(server.closed).toEqual([]);
  });

  test('AC-294 после последней вкладки открывается пустая', async ({ page }) => {
    await openWithChats(page, CHATS.slice(0, 1));

    await closeButton(page, 'My name is Ann').click();
    await dialog(page).getByRole('button', { name: 'Close chat' }).click();

    await expect(tabs(page)).toHaveCount(1);
    await expect(selectedTab(page)).toHaveText(/Llama 4 · New chat/);
    await expect(feed(page)).toContainText('No messages yet. Say hello!');
  });

  test('AC-298 закрыть не удалось: вкладка остаётся, видна ошибка', async ({ page }) => {
    await openWithChats(page, CHATS);
    await page.route(`${LIST_PATTERN}/*/close`, (route) =>
      route.fulfill(problem(500, 'INTERNAL_ERROR')),
    );

    await closeButton(page, 'Venator').click();
    await dialog(page).getByRole('button', { name: 'Close chat' }).click();

    await expect(page.getByText("The chat wasn't closed. Try again.")).toBeVisible();
    await expect(tabs(page)).toHaveCount(3);
  });
});

test.describe('Клавиатура и узкий экран', () => {
  test('AC-300 стрелки переключают вкладки, Tab ведёт к «×» и «+»', async ({ page }) => {
    await openWithChats(page, CHATS.slice(0, 2));

    await selectedTab(page).focus();
    await page.keyboard.press('ArrowLeft');
    await expect(selectedTab(page)).toContainText('My name is Ann');
    await expect(selectedTab(page)).toBeFocused();
    await page.keyboard.press('ArrowRight');
    await expect(selectedTab(page)).toContainText('Venator');
    await page.keyboard.press('Tab');
    await expect(closeButton(page, 'Venator')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(addButton(page)).toBeFocused();
  });

  test('NFR-82 на 320 px страница не шире экрана, кнопки не меньше 24 px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openWithChats(page, CHATS);

    const extraWidth = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(extraWidth).toBeLessThanOrEqual(0);
    await expect(selectedTab(page)).toBeInViewport({ ratio: 0.9 });
    for (const button of await tabBar(page).getByRole('button').all()) {
      const { width, height } = await button.boundingBox();
      expect(Math.min(width, height)).toBeGreaterThanOrEqual(24);
    }
  });
});
