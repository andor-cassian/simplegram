// Приёмочные тесты страниц «User chats» и /privacy. Спецификация: docs/specs/user-chats.md, US-47…US-51.
// Изменять только по явному запросу инженера (DEV-03). Добавлены с разрешения инженера 2026-12-27.
//
// Права и страницы отдаёт настоящий воркер; пользователи и чаты подменяются на уровне сети (TEST-05):
// модель в локальном сервере отключена, настоящих чатов там нет.

import { test, expect } from '@playwright/test';
import { sessionFile } from '../support/browser-session.js';
import { stubPublicSettings } from './support/admin-page.js';
import { json, problem } from './support/page.js';

const SEARCH = '**/api/v1/admin/users/search';
const ANN_ID = 'a'.repeat(32);
const [CHAT_ID, OTHER_CHAT_ID] = ['c1'.repeat(32), 'c2'.repeat(32)];
const person = (id, name, email, changes = {}) => ({
  id,
  name,
  email,
  lastLoginAt: '2026-12-27T13:10:00.000Z',
  conversationCount: 0,
  isSelf: false,
  ...changes,
});
const PEOPLE = [
  person('b'.repeat(32), 'Local Admin', 'admin@example.com', { isSelf: true }),
  person(ANN_ID, 'Ann Example', 'ann@example.com', { conversationCount: 2 }),
  person('d'.repeat(32), null, 'bob@example.com'),
];
const chatRow = (id, day) => ({
  id,
  startedAt: `2026-12-${day}T09:00:00.000Z`,
  lastMessageAt: `2026-12-${day}T10:00:00.000Z`,
});

// Сервер с пользователями и чатами в памяти теста. Записывает запросы.
async function stubServer(page, { messages, truncated = false, deleteStatus = [] } = {}) {
  const server = {
    people: [...PEOPLE],
    chats: [chatRow(CHAT_ID, 27), chatRow(OTHER_CHAT_ID, 25)],
    requests: [],
  };
  const pairs = messages ?? [
    { text: 'My name is Ann', reply: 'Nice to meet you, Ann!' },
    { text: 'What is my name?', reply: 'Your name is Ann.' },
  ];
  const record = (route) => {
    const request = route.request();
    server.requests.push({
      method: request.method(),
      url: request.url(),
      body: request.postDataJSON(),
    });
    return request.method();
  };
  const answerDelete = (route, apply) => {
    const status = deleteStatus.shift() ?? 204;
    if (status !== 204) return route.fulfill(problem(status, 'INTERNAL_ERROR'));
    apply();
    return route.fulfill({ status });
  };
  await page.route(SEARCH, (route) => {
    record(route);
    const query = (route.request().postDataJSON().query ?? '').toLowerCase();
    const users = server.people.filter(({ name, email }) =>
      `${name} ${email}`.toLowerCase().includes(query),
    );
    return route.fulfill(json({ users, nextCursor: null }));
  });
  await page.route('**/api/v1/admin/users/*/conversations', (route) => {
    record(route);
    const isAnn = route.request().url().includes(ANN_ID);
    return route.fulfill(json({ conversations: isAnn ? server.chats : [] }));
  });
  await page.route('**/api/v1/admin/conversations/*/messages', (route) => {
    record(route);
    const isKnown = server.chats.some(({ id }) => route.request().url().includes(id));
    if (!isKnown) return route.fulfill(problem(404, 'CONVERSATION_NOT_FOUND'));
    return route.fulfill(json({ messages: pairs, truncated, model: 'Llama 4 Scout' }));
  });
  await page.route('**/api/v1/admin/conversations/*', (route) => {
    record(route);
    return answerDelete(route, () => {
      server.chats = server.chats.filter(({ id }) => !route.request().url().includes(id));
    });
  });
  await page.route('**/api/v1/admin/users/*', (route) => {
    if (route.request().url().endsWith('/search')) return route.fallback();
    record(route);
    return answerDelete(route, () => {
      server.people = server.people.filter(({ id }) => !route.request().url().includes(id));
    });
  });
  return server;
}

const heading = (page, name) => page.getByRole('heading', { level: 2, name });
const people = (page) => page.locator('#users-list button');
const chats = (page) => page.locator('#user-chats button');
const bubbles = (page) => page.locator('#transcript .message');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const dialog = (page) => page.getByRole('dialog');
const status = (page) => page.locator('#chats-status');

async function openAnn(page) {
  await page.goto('/admin/chats');
  await people(page).filter({ hasText: 'Ann Example' }).click();
  await expect(chats(page)).toHaveCount(2);
}
async function openAnnsChat(page) {
  await openAnn(page);
  await chats(page).first().click();
  await expect(bubbles(page)).toHaveCount(4);
}

test.describe('US-47. Поиск', () => {
  test('AC-214, AC-215 меню ⚙ открывает список, поиск и пустой результат', async ({ page }) => {
    await stubServer(page);
    await page.goto('/');
    await button(page, 'Admin menu').click();
    await page.getByRole('link', { name: 'User chats' }).click();
    await expect(page).toHaveURL('/admin/chats');

    await expect(people(page)).toHaveCount(3);
    await expect(people(page).first()).toContainText('Local Admin (you)');
    await expect(people(page).nth(1)).toContainText('ann@example.com · 2 chats');
    await expect(people(page).nth(2)).toContainText('bob@example.com');

    const input = page.getByRole('searchbox', { name: 'Name or email' });
    await input.fill('  ann ');
    await input.press('Enter');
    await expect(people(page)).toHaveCount(1);
    await input.fill('nobody');
    await button(page, 'Search').click();
    await expect(page.getByText('No users found.')).toBeVisible();
    await expect(input).toHaveValue('nobody');
    await input.fill('');
    await button(page, 'Search').click();
    await expect(people(page)).toHaveCount(3);
  });

  test('AC-216 Show more добавляет следующую страницу', async ({ page }) => {
    const cursor = `1.${ANN_ID}`;
    const cursors = [];
    await page.route(SEARCH, (route) => {
      const body = route.request().postDataJSON();
      cursors.push(body.cursor);
      const page2 = { users: PEOPLE.slice(2), nextCursor: null };
      const page1 = { users: PEOPLE.slice(0, 2), nextCursor: cursor };
      return route.fulfill(json(body.cursor ? page2 : page1));
    });
    await page.goto('/admin/chats');
    await expect(people(page)).toHaveCount(2);
    await button(page, 'Show more').click();
    await expect(people(page)).toHaveCount(3);
    await expect(button(page, 'Show more')).toBeHidden();
    expect(cursors).toEqual([undefined, cursor]);
  });

  test.describe('обычный пользователь', () => {
    test.use({ storageState: sessionFile('ann') });
    test('AC-218 страница ведёт в чат', async ({ page }) => {
      await page.goto('/admin/chats');
      await expect(page).toHaveURL('/');
      await expect(page.getByRole('textbox', { name: 'Message' })).toBeVisible();
    });
  });

  test.describe('гость', () => {
    test.use({ storageState: { cookies: [], origins: [] } });
    test('AC-218 страница ведёт на вход', async ({ page }) => {
      await page.goto('/admin/chats');
      await expect(page).toHaveURL('/');
      await expect(page.getByText('Please login')).toBeVisible();
    });
  });

  test('AC-218 права сняты во время работы — страница уходит в чат', async ({ page }) => {
    await page.route(SEARCH, (route) => route.fulfill(problem(403, 'FORBIDDEN')));
    await page.goto('/admin/chats');
    await expect(page).toHaveURL('/');
  });
});

test.describe('US-48. Чтение', () => {
  test('AC-219 чат: пары по порядку, модель, поля ввода нет', async ({ page }) => {
    await stubServer(page, { truncated: true });
    await openAnnsChat(page);

    await expect(heading(page, /^Chat from Dec 27, 2026/)).toBeFocused();
    await expect(bubbles(page).locator('.message__text')).toHaveText([
      'My name is Ann',
      'Nice to meet you, Ann!',
      'What is my name?',
      'Your name is Ann.',
    ]);
    await expect(bubbles(page).nth(1)).toContainText('Llama 4 Scout');
    await expect(page.getByText('Earlier messages are not shown.')).toBeVisible();
    await expect(page.getByRole('textbox')).toHaveCount(0);

    await button(page, '← Back to user').click();
    await expect(heading(page, 'Ann Example')).toBeFocused();
    await button(page, '← All users').click();
    await expect(people(page)).toHaveCount(3);
  });

  test('AC-219 разметка в сообщении выводится как текст', async ({ page }) => {
    await stubServer(page, { messages: [{ text: '<img src=x onerror=alert(1)>', reply: 'ok' }] });
    await openAnn(page);
    await chats(page).first().click();
    await expect(bubbles(page).first()).toHaveText('<img src=x onerror=alert(1)>');
    await expect(page.locator('#transcript img')).toHaveCount(0);
  });

  test('AC-221 чата уже нет — сообщение и свежий список', async ({ page }) => {
    const server = await stubServer(page);
    await openAnn(page);
    server.chats = server.chats.slice(1);
    await chats(page).first().click();
    await expect(status(page)).toHaveText('This chat no longer exists.');
    await expect(chats(page)).toHaveCount(1);
  });

  test('AC-222 сбой загрузки списка и чата — ошибка и Retry', async ({ page }) => {
    await page.route('**/api/v1/admin/**', (route) =>
      route.fulfill(problem(500, 'INTERNAL_ERROR')),
    );
    await page.goto('/admin/chats');
    await expect(page.getByRole('alert')).toContainText("Couldn't load the data.");
    await expect(page.getByText('No users found.')).toBeHidden();
    await stubServer(page);
    await button(page, 'Retry').click();
    await expect(people(page)).toHaveCount(3);
    await expect(page.getByRole('alert')).toHaveCount(0);

    await people(page).nth(1).click();
    await expect(chats(page)).toHaveCount(2);
    const broken = '**/api/v1/admin/conversations/*/messages';
    await page.route(broken, (route) => route.abort());
    await chats(page).first().click();
    await expect(page.getByRole('alert')).toBeVisible();
    await page.unroute(broken);
    await stubServer(page);
    await button(page, 'Retry').click();
    await expect(bubbles(page)).toHaveCount(4);
  });
});

test.describe('US-49, US-50. Удаление', () => {
  test('AC-224 Cancel и Esc ничего не удаляют, фокус на кнопке', async ({ page }) => {
    const server = await stubServer(page);
    await openAnnsChat(page);
    await button(page, 'Delete chat').click();
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(button(page, 'Delete chat')).toBeFocused();
    await button(page, 'Delete chat').click();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(button(page, 'Delete chat')).toBeFocused();
    expect(server.requests.filter(({ method }) => method === 'DELETE')).toEqual([]);
  });

  test('AC-223 Delete chat удаляет один чат', async ({ page }) => {
    await stubServer(page);
    await openAnnsChat(page);
    await button(page, 'Delete chat').click();
    await expect(dialog(page)).toContainText('This cannot be undone');
    await dialog(page).getByRole('button', { name: 'Delete chat' }).click();
    await expect(status(page)).toHaveText('Chat deleted.');
    await expect(chats(page)).toHaveCount(1);
  });

  test('AC-226, AC-227 Delete user: сбой, затем повтор', async ({ page }) => {
    const server = await stubServer(page, { deleteStatus: [500] });
    await openAnn(page);
    const confirm = async () => {
      await button(page, 'Delete user').click();
      await expect(dialog(page)).toContainText('Ann Example (ann@example.com) and 2 chats');
      await dialog(page).getByRole('button', { name: 'Delete user' }).click();
    };
    await confirm();
    await expect(status(page)).toHaveText(/Couldn't delete everything/);
    await confirm();
    await expect(status(page)).toHaveText('User deleted.');
    await expect(people(page)).toHaveCount(2);

    // AC-231: почта и имя уходят только в теле запроса.
    for (const { url } of server.requests) expect(url).not.toMatch(/ann|example/i);
  });

  test('AC-228 у самого себя кнопки Delete user нет', async ({ page }) => {
    await stubServer(page);
    await page.goto('/admin/chats');
    await people(page).first().click();
    await expect(heading(page, 'Local Admin')).toBeVisible();
    await expect(page.getByText(/^No chats/)).toBeVisible();
    await expect(button(page, 'Delete user')).toBeHidden();
  });
});

test('настоящий сервер: админ видит себя в списке', async ({ page }) => {
  await page.goto('/admin/chats');
  await expect(people(page).filter({ hasText: 'Local Admin (you)' })).toBeVisible();
});

test.describe('US-51. Страница о данных', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('AC-229 открыта без входа, срок хранения действующий', async ({ page }) => {
    await stubPublicSettings(page, { maxMessageLength: 1200, retentionDays: 3 });
    await page.goto('/privacy');
    await expect(heading(page, 'Your data')).toBeVisible();
    await expect(page.getByText(/stored on Cloudflare for up to 3 days/)).toBeVisible();
    // Добавлено с разрешения инженера 2026-12-27 (docs/specs/statistics.md, FR-221).
    await expect(page.getByText(/Usage numbers .* are kept for 30 days/)).toBeVisible();
    await expect(page.getByText(/not used for anything else/)).toHaveCount(0);
    await page.goto('/');
    await expect(page.getByRole('link', { name: /privacy/i })).toHaveCount(0);
  });

  test('AC-230 настройки недоступны — 7 дней', async ({ page }) => {
    await page.route('**/api/v1/settings', (route) => route.abort());
    await page.goto('/privacy');
    await expect(page.getByText(/for up to 7 days/)).toBeVisible();
  });
});
