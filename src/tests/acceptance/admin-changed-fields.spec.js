// Приёмочные тесты админки: подсветка несохранённых правок (US-09, FR-168, FR-169).
// Спецификация: docs/specs/admin.md. Изменять только по явному запросу инженера (DEV-03).

import { test, expect } from '@playwright/test';
import {
  ADMIN_PATH,
  adminState,
  field,
  promptGroup,
  saveButton,
  stubAdmin,
  stubAdminProblem,
} from './support/admin-page.js';

const own = (system) => ({
  values: { promptBudgetTokens: 8000, replyMaxTokens: 400, replyTemperature: 0.3 },
  prompts: { system },
});
const model = (id, name) => ({
  id,
  name,
  inputNeuronsPerMillion: 1,
  outputNeuronsPerMillion: 1,
  reasoningTokens: 0,
  systemTokens: 265,
  defaults: own('Default rules'),
});
const state = adminState({
  activeModel: 'llama-4-scout',
  models: { 'gpt-oss-20b': own('GPT rules') },
  replyModels: [model('llama-4-scout', 'Llama 4 Scout'), model('gpt-oss-20b', 'gpt-oss-20b')],
});

const marks = (page) => page.getByText('Changed', { exact: true });
const total = (page) => page.getByText(/^Unsaved changes: \d+$/);
const viewed = (page) => page.getByLabel('View model settings');
const newChats = (page) => page.getByLabel('Model for new chats');

async function open(page, options = {}) {
  await stubAdmin(page, { state, ...options });
  await page.goto(ADMIN_PATH);
  await expect(field(page, 'Window, tokens')).toBeVisible();
}

test.describe('US-09. Несохранённые правки', () => {
  test('AC-187 изменённые поля отмечены, правки сосчитаны', async ({ page }) => {
    await open(page);
    await expect(marks(page)).toHaveCount(0);
    await expect(total(page)).toHaveCount(0);

    await field(page, 'Window, tokens').fill('3000');
    await expect(field(page, 'Window, tokens')).toHaveAccessibleDescription(/^Changed/);
    await field(page, 'Summarize prompt').fill('New rules');
    await expect(promptGroup(page, 'Summarize prompt')).toContainText('Changed');
    await newChats(page).selectOption('gpt-oss-20b');

    await expect(marks(page)).toHaveCount(3);
    await expect(total(page)).toHaveText('Unsaved changes: 3');
  });

  test('AC-187 возврат прежнего значения снимает отметку', async ({ page }) => {
    await open(page);

    await field(page, 'Window, tokens').fill('3000');
    await expect(marks(page)).toHaveCount(1);
    await field(page, 'Window, tokens').fill('4000');

    await expect(marks(page)).toHaveCount(0);
    await expect(total(page)).toHaveCount(0);
  });

  test('AC-187 Reset to default отмечает промпт', async ({ page }) => {
    await open(page);

    const reset = { name: 'Reset to default' };
    await promptGroup(page, 'System prompt').getByRole('button', reset).click();

    await expect(promptGroup(page, 'System prompt')).toContainText('Changed');
    await expect(marks(page)).toHaveCount(1);
  });

  test('AC-188 после ошибки отметки остаются', async ({ page }) => {
    await open(page, { onSave: () => stubAdminProblem(503, 'SETTINGS_UNAVAILABLE') });

    await field(page, 'Window, tokens').fill('3000');
    await saveButton(page).click();

    await expect(page.getByText(/^Couldn't save/)).toBeVisible();
    await expect(marks(page)).toHaveCount(1);
  });

  test('AC-188 после сохранения отметок нет, новая правка убирает «Saved.»', async ({ page }) => {
    await open(page);

    await field(page, 'Window, tokens').fill('3000');
    await saveButton(page).click();
    await expect(page.getByText(/^Saved\./)).toBeVisible();
    await expect(marks(page)).toHaveCount(0);
    await expect(total(page)).toHaveCount(0);

    await field(page, 'Window, tokens').fill('3500');
    await expect(page.getByText(/^Saved\./)).toHaveCount(0);
    await expect(total(page)).toHaveText('Unsaved changes: 1');
  });

  test('AC-189 правки другой модели названы под списком', async ({ page }) => {
    await open(page);
    const note = page.getByText('Unsaved changes in gpt-oss-20b');

    await viewed(page).selectOption('gpt-oss-20b');
    await expect(marks(page)).toHaveCount(0);
    await field(page, 'Reply temperature').fill('0.8');
    await expect(marks(page)).toHaveCount(1);
    await expect(note).toHaveCount(0);

    await viewed(page).selectOption('llama-4-scout');
    await expect(marks(page)).toHaveCount(0);
    await expect(note).toBeVisible();
    await expect(total(page)).toHaveText('Unsaved changes: 1');
  });
});
