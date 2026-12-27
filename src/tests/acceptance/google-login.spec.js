// Приёмочные тесты страниц входа, своих чатов и меню админа. Спецификация: docs/specs/google-login.md.
// Изменять только по явному запросу инженера (DEV-03). Добавлены с разрешения инженера 2026-12-27.
//
// Вход идёт через настоящий воркер и подставной Google (scripts/fake-google.js). Модель в локальном
// сервере отключена: ответы на сообщения подменяются на уровне сети (TEST-05).

import { test, expect } from '@playwright/test';
import { sessionFile } from '../support/browser-session.js';
import { stubAdmin } from './support/admin-page.js';
import {
  API_PATH,
  CONVERSATION_ID,
  feed,
  messageInput,
  openWithStoredConversation,
  problem,
  recordMessages,
  send,
  stubHistory,
  systemMessages,
  userMessages,
} from './support/page.js';

const signInButton = (page) => page.getByRole('link', { name: 'Sign in with Google' });
const signOutButton = (page) => page.getByRole('button', { name: 'Sign out' });
const newChatButton = (page) => page.getByRole('button', { name: 'New chat', exact: true });
const gear = (page) => page.getByRole('button', { name: 'Admin menu' });
const dialog = (page) => page.getByRole('dialog', { name: 'Start a new chat?' });

async function signInAs(page, name) {
  await page.goto('/');
  await signInButton(page).click();
  await page.getByRole('link', { name }).click();
}

test.describe('US-42. Страница входа', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('AC-195 без сессии — страница входа, без чата и текста о данных', async ({ page }) => {
    await page.goto('/');

    await expect(page.getByText('Please login')).toBeVisible();
    await expect(signInButton(page)).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Imperial-Comnet/HOLONET-01');
    await expect(page.getByRole('button', { name: /Switch to (dark|light) theme/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Switch to Aurebesh letters' })).toBeVisible();
    await expect(messageInput(page)).toHaveCount(0);
    await expect(page.getByText(/stored/)).toHaveCount(0);
  });

  test('AC-196, AC-204, AC-201 вход, пустой чат, выход', async ({ page, context }) => {
    await signInAs(page, /Ann Example/);

    await expect(feed(page)).toContainText('No messages yet. Say hello!');
    await expect(page.locator('#user-name')).toHaveText('Ann Example');
    const cookies = await context.cookies();
    expect(cookies.find(({ name }) => name === '__Host-session')).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
    });

    await signOutButton(page).click();
    await expect(signInButton(page)).toBeVisible();
    await context.addCookies(cookies);
    await page.goto('/');
    await expect(signInButton(page)).toBeVisible();
  });

  test('AC-197 отказ на странице Google', async ({ page }) => {
    await signInAs(page, 'Cancel');

    await expect(page.getByRole('alert')).toHaveText('Sign-in was cancelled. You can try again.');
    await expect(signInButton(page)).toBeVisible();
    await page.reload();
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('AC-198 адрес возврата без начатого входа', async ({ page }) => {
    await page.goto('/auth/google/callback?code=stolen&state=forged');

    await expect(page.getByRole('alert')).toHaveText(/Google sign-in didn't work/);
    await expect(signInButton(page)).toBeVisible();
  });

  test('AC-200 вход недоступен', async ({ page }) => {
    await page.goto('/?login=unavailable');
    await expect(page.getByRole('alert')).toHaveText(/unavailable right now/);
  });

  test('AC-209 /admin без сессии ведёт на вход', async ({ page }) => {
    await page.goto('/admin');
    await expect(page).toHaveURL('/');
    await expect(signInButton(page)).toBeVisible();
  });
});

test.describe('US-43, US-44. Свои чаты', () => {
  test('AC-202 сессия истекла: текст не теряется и ждёт после входа', async ({ page }) => {
    await page.goto('/');
    await page.route(`**${API_PATH}`, (route) => route.fulfill(problem(401, 'UNAUTHENTICATED')));
    await send(page, 'Important question');

    const message = userMessages(page).last();
    await expect(message).toContainText('Important question');
    await expect(message).toContainText('Your session has ended');
    await message.getByRole('link', { name: 'Sign in' }).click();
    await page.getByRole('link', { name: /Local Admin/ }).click();

    await expect(messageInput(page)).toHaveValue('Important question');
  });

  test('AC-203 после входа открыт прошлый чат', async ({ page }) => {
    await stubHistory(page, [{ text: 'My name is Ann', reply: 'Nice to meet you, Ann!' }]);
    await page.goto('/');
    await openWithStoredConversation(page);
    await expect(userMessages(page)).toHaveText(['My name is Ann']);

    const bodies = await recordMessages(page);
    await send(page, 'What is my name?');
    await expect(systemMessages(page)).toHaveCount(2);
    expect(bodies[0]).toMatchObject({ conversationId: CONVERSATION_ID });
  });

  test('AC-203 пользователь не загрузился: Retry открывает чат', async ({ page }) => {
    await page.route('**/api/v1/me', (route) => route.fulfill(problem(500, 'INTERNAL_ERROR')));
    await page.goto('/');
    await expect(feed(page).getByText("Couldn't load your conversation.")).toBeVisible();

    await page.unrouteAll();
    await feed(page).getByRole('button', { name: 'Retry' }).click();
    await expect(feed(page).getByText("Couldn't load your conversation.")).toHaveCount(0);
    await expect(page.locator('#user-name')).toHaveText('Local Admin');
  });

  test('AC-206 New chat предупреждает и не удаляет прежний чат', async ({ page }) => {
    const deleted = [];
    page.on('request', (sent) => {
      if (sent.method() === 'DELETE') deleted.push(sent.url());
    });
    await stubHistory(page, [{ text: 'My name is Ann', reply: 'Nice to meet you, Ann!' }]);
    await page.goto('/');
    await openWithStoredConversation(page);
    await expect(userMessages(page)).toHaveCount(1);

    await newChatButton(page).click();
    await expect(dialog(page)).toContainText("You won't be able to come back");
    await dialog(page).getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog(page)).toBeHidden();
    await expect(userMessages(page)).toHaveCount(1);

    await newChatButton(page).click();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).toBeHidden();
    await expect(userMessages(page)).toHaveCount(1);
    await expect(newChatButton(page)).toBeFocused();

    await newChatButton(page).click();
    await dialog(page).getByRole('button', { name: 'Start new chat' }).click();
    await expect(userMessages(page)).toHaveCount(0);
    await expect(messageInput(page)).toBeFocused();
    const bodies = await recordMessages(page);
    await send(page, 'Hello');
    await expect(systemMessages(page)).toHaveCount(1);
    expect(bodies[0]).toEqual(expect.not.objectContaining({ conversationId: expect.anything() }));
    expect(deleted).toEqual([]);
  });
});

test.describe('US-45. Меню админа', () => {
  test('AC-207 меню открывается, работает с клавиатуры и закрывается по Esc', async ({ page }) => {
    await stubAdmin(page);
    await page.goto('/');
    const settings = page.getByRole('link', { name: 'Settings' });
    await expect(settings).toBeHidden();

    await gear(page).focus();
    await page.keyboard.press('Enter');
    await expect(gear(page)).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Tab');
    await expect(settings).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(settings).toBeHidden();
    await expect(gear(page)).toBeFocused();

    await gear(page).click();
    await feed(page).click();
    await expect(settings).toBeHidden();
    await gear(page).click();
    await settings.click();
    await expect(page).toHaveURL('/admin');
    await expect(page.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
  });

  test('AC-207 порядок кнопок: тема, ⚙, Sign out', async ({ page }) => {
    await page.goto('/');
    await expect(gear(page)).toBeVisible();
    const names = await page
      .locator('.app-header__actions button')
      .evaluateAll((buttons) =>
        buttons.map((it) => it.getAttribute('aria-label') ?? it.textContent),
      );
    expect(names.slice(-2)).toEqual(['Admin menu', 'Sign out']);
    expect(names.at(-3)).toMatch(/theme$/);
  });

  test.describe('обычный пользователь', () => {
    test.use({ storageState: sessionFile('ann') });

    test('AC-208 кнопки ⚙ нет в разметке, /admin ведёт в чат', async ({ page }) => {
      await page.goto('/admin');

      await expect(page).toHaveURL('/');
      await expect(page.locator('#user-name')).toHaveText('Ann Example');
      await expect(messageInput(page)).toBeVisible();
      await expect(page.locator('.admin-menu')).toHaveCount(0);
      expect((await page.request.get('/api/v1/admin/settings')).status()).toBe(403);
    });
  });
});

test('AC-211 дневной лимит: сообщение сохранено, показано время сброса', async ({ browser }) => {
  const context = await browser.newContext({ timezoneId: 'Europe/Berlin' });
  const page = await context.newPage();
  await page.goto('/');
  const answer = problem(429, 'DAILY_LIMIT_REACHED');
  const body = JSON.stringify({
    ...JSON.parse(answer.body),
    resetAt: '2027-01-11T00:00:00.000Z',
  });
  await page.route(`**${API_PATH}`, (route) => route.fulfill({ ...answer, body }));

  await send(page, 'One more');

  const message = userMessages(page).last();
  await expect(message).toContainText('One more');
  await expect(message).toContainText(
    "You've reached today's message limit. It resets at 01:00 AM",
  );
  await expect(message.getByRole('button', { name: 'Retry' })).toBeVisible();
  await context.close();
});
