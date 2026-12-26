// Поля одного ряда админки стоят на одном уровне, даже если подсказка соседа длиннее: раньше
// короткое поле растягивалось до высоты ряда, и список «Model for new chats» съезжал вниз.

import { test, expect } from '@playwright/test';
import { ADMIN_PATH, adminState, stubAdmin } from '../acceptance/support/admin-page.js';

const base = adminState();
const own = {
  values: { promptBudgetTokens: 8000, replyMaxTokens: 400, replyTemperature: 0.3 },
  prompts: { system: base.prompts.system },
};
const model = (id) => ({
  id,
  name: id,
  inputNeuronsPerMillion: 1,
  outputNeuronsPerMillion: 1,
  reasoningTokens: 0,
  systemTokens: 265,
  defaults: own,
});
const state = adminState({
  activeModel: 'llama-4-scout',
  models: { 'gpt-oss-20b': own },
  replyModels: [model('llama-4-scout'), model('gpt-oss-20b')],
});

test('поля одного ряда стоят на одном уровне и одной высоты', async ({ page }) => {
  await stubAdmin(page, { state });
  await page.goto(ADMIN_PATH);
  await expect(page.getByLabel('Model for new chats')).toBeVisible();

  const fields = await page.locator('.admin__group .field:visible').evaluateAll((items) =>
    items.map((item) => {
      const input = item.querySelector('.field__input').getBoundingClientRect();
      const row = Math.round(item.getBoundingClientRect().top);
      return { row, top: input.top, height: input.height };
    }),
  );

  expect(fields.length).toBeGreaterThan(2);
  for (const { row, top, height } of fields) {
    const first = fields.find((field) => field.row === row);
    expect(top).toBeCloseTo(first.top, 0);
    expect(height).toBeCloseTo(fields[0].height, 0);
  }
});
