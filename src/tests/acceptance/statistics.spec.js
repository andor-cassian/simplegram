// Приёмочные тесты страницы «Statistics». Спецификация: docs/specs/statistics.md, US-52…US-54.
// Изменять только по явному запросу инженера (DEV-03). Добавлены с разрешения инженера 2026-12-27.
//
// Права и страницу отдаёт настоящий воркер; числа и тексты подменяются на уровне сети (TEST-05):
// модель в локальном сервере отключена. Учёт и суммы проверяет statistics-api.test.js.

import { test, expect } from '@playwright/test';
import { sessionFile } from '../support/browser-session.js';
import { json, problem } from './support/page.js';

const API = '**/api/v1/admin/statistics';
const DAY = '2026-12-27';
const ID = { reply: 'a1'.repeat(16), search: 'b2'.repeat(16), failed: 'c3'.repeat(16) };
const CURSOR = `1.${ID.reply}`;
const ann = { who: 'user', name: 'Ann Example', email: 'ann@example.com' };
const service = { who: 'service', name: null, email: null };
const totals = (changes) => ({
  day: DAY,
  messages: 5,
  calls: 12,
  callsWithoutUsage: 1,
  inputTokens: 10_000,
  outputTokens: 800,
  neurons: 1234.5,
  ...changes,
});
const DAYS = [totals(), totals({ day: '2026-12-26', messages: 1, calls: 1, callsWithoutUsage: 0 })];
const callRow = (id, changes = {}) => ({
  id,
  at: `${DAY}T10:00:00.000Z`,
  kind: 'reply',
  model: 'Llama 4 Scout',
  outcome: 'ok',
  inputTokens: 900,
  outputTokens: 40,
  neurons: 25.18,
  durationMs: 1500,
  ...ann,
  ...changes,
});
const CALLS = [
  callRow(ID.reply),
  callRow(ID.failed, {
    kind: 'extract',
    outcome: 'timeout',
    inputTokens: null,
    outputTokens: null,
    neurons: null,
  }),
];
const message = (role, content) => ({ role, content });
const part = (name, tokens, ...messages) => ({ name, tokens, messages });
const CALL = {
  kind: 'reply',
  parts: [
    part('system', 700, message('system', 'You are a helpful assistant.')),
    part(
      'pinnedFacts',
      20,
      message('user', '<pinned_facts>Likes tea'),
      message('assistant', 'Noted.'),
    ),
    part('window', 60, message('user', 'Hello'), message('assistant', 'Hi!')),
    part('question', 9, message('user', '<img src=x onerror=alert(1)>')),
    part('search', 40, message('assistant', '{}'), message('user', 'Found: green tea')),
  ],
  output: '{"reply":"<b>Tea</b>"}',
};

async function stubStatistics(page, { days = DAYS, call = CALL } = {}) {
  await page.route(`${API}/days`, (route) =>
    route.fulfill(json({ days, dailyLimitNeurons: 10_000, resetAt: '2026-12-28T00:00:00.000Z' })),
  );
  await page.route(`${API}/days/*`, (route) =>
    route.fulfill(
      json({
        day: DAY,
        kinds: [
          { kind: 'reply', calls: 7, neurons: 1000 },
          { kind: 'extract', calls: 5, neurons: 234.5 },
        ],
        people: [
          { ...ann, userId: 'a'.repeat(32), calls: 11, neurons: 1200 },
          { ...service, userId: null, calls: 1, neurons: 34.5 },
        ],
      }),
    ),
  );
  await page.route(`${API}/days/*/calls*`, (route) => {
    const isNext = route.request().url().includes('cursor=');
    const next = { calls: [callRow(ID.search, service)], nextCursor: null };
    return route.fulfill(json(isNext ? next : { calls: CALLS, nextCursor: CURSOR }));
  });
  await page.route(`${API}/calls/*`, (route) =>
    route.fulfill(call ? json(call) : problem(404, 'CONVERSATION_NOT_FOUND')),
  );
}

const days = (page) => page.locator('#days-list button');
const calls = (page) => page.locator('#calls-list button');
const parts = (page) => page.locator('#call-sent details');
const button = (page, name) => page.getByRole('button', { name, exact: true });
const heading = (page, name) => page.getByRole('heading', { level: 2, name });

async function openDay(page) {
  await page.goto('/admin/statistics');
  await days(page).first().click();
  await expect(calls(page)).toHaveCount(2);
}
async function openCall(page) {
  await openDay(page);
  await calls(page).first().click();
}

test.describe('US-52. Дни', () => {
  test('AC-232 меню ⚙ открывает дни: нейроны, доля, вызовы без usage', async ({ page }) => {
    await stubStatistics(page);
    await page.goto('/');
    await button(page, 'Admin menu').click();
    await page.getByRole('link', { name: 'Statistics' }).click();
    await expect(page).toHaveURL('/admin/statistics');

    await expect(days(page)).toHaveCount(2);
    const first = days(page).first();
    await expect(first).toContainText('Dec 27, 2026');
    await expect(first).toContainText('1,234.5 of 10,000 neurons (12.35%)');
    await expect(first).toContainText('5 messages · 12 calls · 10,000 tokens in, 800 out');
    await expect(first).toContainText('1 call without usage');
    await expect(days(page).nth(1)).not.toContainText('without usage');
    await expect(page.getByText(/Cloudflare may show more/)).toBeVisible();
    await expect(page.getByText(/next reset is at \d+:\d+/)).toBeVisible();
  });

  test('AC-235 вызовов ещё не было', async ({ page }) => {
    await stubStatistics(page, { days: [] });
    await page.goto('/admin/statistics');
    await expect(page.getByText('No model calls yet.')).toBeVisible();
  });

  test('AC-236 сбой загрузки дней, дня и вызова — ошибка и Retry', async ({ page }) => {
    const breakAll = () =>
      page.route(`${API}/**`, (route) => route.fulfill(problem(500, 'INTERNAL_ERROR')));
    const expectRetry = async () => {
      await expect(page.getByRole('alert')).toContainText("Couldn't load the data.");
      await stubStatistics(page);
      await button(page, 'Retry').click();
      await expect(page.getByRole('alert')).toHaveCount(0);
    };
    await breakAll();
    await page.goto('/admin/statistics');
    await expect(page.getByText('No model calls yet.')).toBeHidden();
    await expectRetry();
    await breakAll();
    await days(page).first().click();
    await expectRetry();
    await breakAll();
    await calls(page).first().click();
    await expectRetry();
    await expect(parts(page)).toHaveCount(5);
  });

  for (const [who, state] of [
    ['пользователя — в чат', sessionFile('ann')],
    ['гостя — на вход', { cookies: [], origins: [] }],
  ]) {
    test.describe(who, () => {
      test.use({ storageState: state });
      test(`AC-240 страница ведёт ${who}`, async ({ page }) => {
        await page.goto('/admin/statistics');
        await expect(page).toHaveURL('/');
      });
    });
  }
});

test.describe('US-53. День', () => {
  test('AC-238 расход по видам и людям, вызовы страницами', async ({ page }) => {
    await stubStatistics(page);
    await openDay(page);
    await expect(heading(page, 'Dec 27, 2026')).toBeFocused();
    const byKind = page.getByRole('table', { name: 'By call type' });
    await expect(byKind.getByRole('row', { name: 'Pinned facts 5 234.5' })).toBeVisible();
    const byUser = page.getByRole('table', { name: 'By user' });
    await expect(byUser).toContainText('Ann Example · ann@example.com');
    await expect(byUser.getByRole('row', { name: 'Release check 1 34.5' })).toBeVisible();
    await expect(calls(page).nth(1)).toContainText('usage unknown · timed out');

    await button(page, 'Show more').click();
    await expect(calls(page)).toHaveCount(3);
    await expect(calls(page).nth(2)).toContainText('Release check');
    await expect(button(page, 'Show more')).toBeHidden();

    await button(page, '← All days').click();
    await expect(heading(page, 'Statistics')).toBeFocused();
    await expect(days(page)).toHaveCount(2);
  });
});

test.describe('US-54. Вызов', () => {
  test('AC-241, AC-242 части с токенами, вопрос открыт, ниже ответ', async ({ page }) => {
    await stubStatistics(page);
    await openCall(page);
    await expect(parts(page).locator('summary')).toHaveText([
      'System prompt · 700 tokens',
      'Pinned facts · 20 tokens',
      'Recent messages · 60 tokens',
      'Question · 9 tokens',
      'Search results · 40 tokens',
    ]);
    const facts = parts(page).nth(1);
    await expect(facts.getByText('Likes tea')).toBeHidden();
    await facts.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(facts.getByText('Likes tea')).toBeVisible();
    await expect(page.locator('#call-details')).toContainText('1.5 s');

    await button(page, '← Back to day').click();
    await expect(calls(page)).toHaveCount(2);
  });

  test('AC-243 чат удалён: пояснение вместо текста, числа на месте', async ({ page }) => {
    await stubStatistics(page, { call: null });
    await openCall(page);
    await expect(page.getByText(/The text is no longer stored/)).toBeVisible();
    await expect(page.locator('#call-details')).toContainText('25.18 neurons');
    await expect(page.getByText('Sent to the model')).toBeHidden();
  });

  test('AC-244 разметка в вопросе и ответе — текст', async ({ page }) => {
    await stubStatistics(page);
    await openCall(page);
    await expect(parts(page).nth(3)).toContainText('<img src=x onerror=alert(1)>');
    await expect(page.locator('#call-received')).toHaveText('{"reply":"<b>Tea</b>"}');
    await expect(page.locator('#call-body img, #call-body b')).toHaveCount(0);
  });

  test('модель не ответила — вместо ответа пояснение', async ({ page }) => {
    await stubStatistics(page, { call: { ...CALL, output: null } });
    await openCall(page);
    await expect(page.getByText('The model did not answer.')).toBeVisible();
  });
});

test('настоящий сервер: страница открывается без данных', async ({ page }) => {
  await page.goto('/admin/statistics');
  await expect(page.locator('#days-loading')).toBeHidden();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByText(/next reset is at/)).toBeVisible();
});
