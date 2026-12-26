// Приёмочные тесты страниц: выбор модели в админке и название модели в чате (US-37…US-40).
// Спецификация: docs/specs/reply-model.md. Утверждены инженером 2026-12-26.
// Изменять только по явному запросу инженера (DEV-03).

import { test, expect } from '@playwright/test';
import {
  ADMIN_PATH,
  adminState,
  field,
  promptGroup,
  saveButton,
  stubAdmin,
  stubAdminProblem,
} from '../support/admin-page.js';
import {
  CONVERSATION_ID,
  HISTORY_PATTERN,
  API_PATH,
  json,
  openWithStoredConversation,
  send,
  stubProblem,
  systemMessages,
  userMessages,
} from '../support/page.js';

const own = (system, replyTemperature) => ({
  values: { promptBudgetTokens: 8000, replyMaxTokens: 400, replyTemperature, historySearches: 1 },
  prompts: { system },
});
const model = (id, name, prices, defaults) => ({
  id,
  name,
  inputNeuronsPerMillion: prices[0],
  outputNeuronsPerMillion: prices[1],
  reasoningTokens: prices[2],
  systemTokens: 265,
  defaults,
});
const base = adminState();
const state = adminState({
  activeModel: 'llama-4-scout',
  models: { 'gpt-oss-20b': own('GPT rules', 0.5) },
  replyModels: [
    model('llama-4-scout', 'Llama 4 Scout', [24545, 77273, 0], own(base.prompts.system, 0.3)),
    model('gpt-oss-20b', 'gpt-oss-20b', [18182, 27273, 400], own('GPT default', 0.3)),
  ],
  values: { ...base.values, historySearches: 1 },
  bounds: { ...base.bounds, historySearches: { min: 0, max: 3, step: 1 } },
});

const modelList = (page) => page.getByLabel('Model settings');
const newChatsList = (page) => page.getByLabel('Model for new chats');
const unsavedNote = (page) => page.getByText(/^Not saved yet/);

async function openAdmin(page, options = {}) {
  const saved = await stubAdmin(page, { state, ...options });
  await page.goto(ADMIN_PATH);
  await expect(modelList(page)).toHaveValue('llama-4-scout');
  return saved;
}

test.describe('US-37, US-40. Модели в админке', () => {
  test('AC-166 модель включают в списке, запрос содержит её имя', async ({ page }) => {
    const saved = await openAdmin(page);

    await newChatsList(page).selectOption('gpt-oss-20b');
    await saveButton(page).click();

    await expect(page.getByText('Saved.')).toBeVisible();
    expect(saved[0].activeModel).toBe('gpt-oss-20b');
    await expect(modelList(page)).toHaveValue('llama-4-scout');
  });

  test('AC-186 до сохранения видно, какая модель ещё работает', async ({ page }) => {
    await openAdmin(page);
    await expect(newChatsList(page)).toHaveValue('llama-4-scout');
    await expect(unsavedNote(page)).toHaveCount(0);

    await newChatsList(page).selectOption('gpt-oss-20b');
    await expect(unsavedNote(page)).toContainText('new chats still use Llama 4 Scout');

    await newChatsList(page).selectOption('llama-4-scout');
    await expect(unsavedNote(page)).toHaveCount(0);
  });

  test('AC-186 после ошибки сохранения пометка остаётся', async ({ page }) => {
    await openAdmin(page, { onSave: () => stubAdminProblem(503, 'SETTINGS_UNAVAILABLE') });

    await newChatsList(page).selectOption('gpt-oss-20b');
    await saveButton(page).click();

    await expect(page.getByText(/^Couldn't save/)).toBeVisible();
    await expect(unsavedNote(page)).toBeVisible();
  });

  test('AC-186 после сохранения пометка исчезает', async ({ page }) => {
    const next = { ...state, version: state.version + 1, activeModel: 'gpt-oss-20b' };
    await openAdmin(page, { onSave: () => json(next) });

    await newChatsList(page).selectOption('gpt-oss-20b');
    await expect(unsavedNote(page)).toBeVisible();
    await saveButton(page).click();

    await expect(page.getByText('Saved.')).toBeVisible();
    await expect(newChatsList(page)).toHaveValue('gpt-oss-20b');
    await expect(unsavedNote(page)).toHaveCount(0);
  });

  test('AC-181 просмотр и правка модели её не включают', async ({ page }) => {
    const saved = await openAdmin(page);

    await modelList(page).selectOption('gpt-oss-20b');
    await expect(field(page, 'System prompt')).toHaveValue('GPT rules');
    await expect(newChatsList(page)).toHaveValue('llama-4-scout');
    await field(page, 'Reply temperature').fill('0.8');
    await saveButton(page).click();

    await expect(page.getByText('Saved.')).toBeVisible();
    expect(saved[0].activeModel).toBe('llama-4-scout');
    expect(saved[0].models['gpt-oss-20b'].values.replyTemperature).toBe(0.8);
    expect(saved[0].values.replyTemperature).toBe(0.3);
  });

  test('AC-181 переключение списка не теряет правки (FR-164)', async ({ page }) => {
    await openAdmin(page);

    await field(page, 'Reply temperature').fill('0.6');
    await modelList(page).selectOption('gpt-oss-20b');
    await expect(field(page, 'Reply temperature')).toHaveValue('0.5');
    await modelList(page).selectOption('llama-4-scout');

    await expect(field(page, 'Reply temperature')).toHaveValue('0.6');
  });

  test('AC-178 оценка стоимости считается по показанной модели', async ({ page }) => {
    await openAdmin(page);
    const cost = page.getByText(/neurons per message/);
    const before = await cost.textContent();

    await modelList(page).selectOption('gpt-oss-20b');

    await expect(cost).not.toHaveText(before);
  });

  test('AC-184 ошибка модели открывает её настройки', async ({ page }) => {
    const detail = 'gpt-oss-20b: Prompt budget must be at least 5265 tokens.';
    await openAdmin(page, {
      onSave: () =>
        stubAdminProblem(400, 'VALIDATION_ERROR', {
          field: 'models.gpt-oss-20b.values.promptBudgetTokens',
          detail,
        }),
    });

    await saveButton(page).click();

    await expect(modelList(page)).toHaveValue('gpt-oss-20b');
    await expect(page.getByText(detail)).toBeVisible();
  });

  test('AC-185 сброс промпта одной модели не трогает другую', async ({ page }) => {
    const saved = await openAdmin(page);

    await modelList(page).selectOption('gpt-oss-20b');
    const reset = { name: 'Reset to default' };
    await promptGroup(page, 'System prompt').getByRole('button', reset).click();
    await saveButton(page).click();

    await expect(page.getByText('Saved.')).toBeVisible();
    expect(saved[0].models['gpt-oss-20b'].prompts.system).toBe('GPT default');
    expect(saved[0].prompts.system).toBe(base.prompts.system);
  });
});

test.describe('US-38. Название модели в чате', () => {
  test('AC-180 название видно у ответа до и после обновления страницы', async ({ page }) => {
    const reply = { reply: 'Hi!', conversationId: CONVERSATION_ID, model: 'gpt-oss-20b' };
    await page.route(`**${API_PATH}`, (route) => route.fulfill(json(reply)));
    const messages = [{ text: 'Hello', reply: 'Hi!' }];
    await page.route(HISTORY_PATTERN, (route) =>
      route.fulfill(json({ messages, truncated: false, model: 'gpt-oss-20b' })),
    );
    await page.goto('/');

    await send(page, 'Hello');
    await expect(systemMessages(page)).toContainText('AI · gpt-oss-20b');
    await openWithStoredConversation(page);

    await expect(systemMessages(page)).toContainText('AI · gpt-oss-20b');
  });

  test('AC-173 сбой модели: Not sent и Retry', async ({ page }) => {
    await stubProblem(page, 503, 'MODEL_UNAVAILABLE');
    await page.goto('/');

    await send(page, 'Hello');

    await expect(userMessages(page).last()).toContainText('Not sent');
    await expect(page.getByRole('button', { name: 'Retry' })).toBeVisible();
  });
});
