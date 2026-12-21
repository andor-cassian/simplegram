// Приёмочные тесты интерфейса этапа 9: бюджет закреплённых фактов и промпт извлечения в админке.
// Спецификация: docs/specs/pinned-facts.md (AC-118, AC-120). Изменять только по явному запросу
// инженера (DEV-03). Тесты добавлены с разрешения инженера 2026-12-21.

import { test, expect } from '@playwright/test';
import { json } from './support/page.js';
import {
  ADMIN_PATH,
  adminState,
  stubAdmin,
  field,
  promptGroup,
  saveButton,
} from './support/admin-page.js';

const EXTRACT_PROMPT = 'Extract stable facts about the visitor as JSON.';

// Состояние админки этапа 9 (контракт 3.4.0); системный промпт заглушки — 265 токенов.
function stage9State() {
  const state = adminState();
  const values = {
    ...state.values,
    recallTokens: 500,
    driftWarningPercent: 3,
    compressAtPercent: 60,
    pinnedFactsTokens: 300,
  };
  const prompts = { ...state.prompts, extract: EXTRACT_PROMPT };
  return {
    ...state,
    values,
    prompts,
    defaults: { values, prompts },
    bounds: {
      ...state.bounds,
      recallTokens: { min: 0, max: 1000, step: 1 },
      driftWarningPercent: { min: 1, max: 20, step: 1 },
      compressAtPercent: { min: 50, max: 70, step: 1 },
      pinnedFactsTokens: { min: 0, max: 1000, step: 1 },
    },
    promptTokens: { ...state.promptTokens, extract: 12 },
  };
}

async function openAdmin(page) {
  const saved = await stubAdmin(page, { state: stage9State() });
  await page.route('**/api/v1/admin/token-accuracy', (route) =>
    route.fulfill(
      json({
        samples: 0,
        tokenizerRatio: null,
        roughRatio: null,
        minRatio: null,
        maxRatio: null,
        driftWarningPercent: 3,
        withinThreshold: 0,
        updatedAt: null,
      }),
    ),
  );
  await page.goto(ADMIN_PATH);
  return saved;
}

const breakdown = (page) => page.locator('#budget-breakdown');

test.describe('US-27. Бюджет фактов и промпт извлечения в админке', () => {
  test('AC-118 поле «Pinned facts, tokens»: 300, подсказка 0–1000, строка бюджета, сохранение 0', async ({
    page,
  }) => {
    const saved = await openAdmin(page);

    const budget = field(page, 'Pinned facts, tokens');
    await expect(budget).toHaveValue('300');
    await expect(page.locator('#pinnedFactsTokens-range')).toHaveText('0–1000');
    await expect(breakdown(page)).toContainText('Pinned facts up to 300 tokens');

    await budget.fill('0');
    await expect(breakdown(page)).toContainText('Pinned facts up to 0 tokens');
    await saveButton(page).click();

    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0].values.pinnedFactsTokens).toBe(0);
  });

  test('AC-120 промпт «Extract facts» редактируется и сбрасывается к значению по умолчанию', async ({
    page,
  }) => {
    const saved = await openAdmin(page);

    const group = promptGroup(page, 'Extract facts prompt');
    const prompt = group.getByRole('textbox');
    await expect(prompt).toHaveValue(EXTRACT_PROMPT);
    await expect(group.getByText('12 tokens')).toBeVisible();

    await prompt.fill('Custom extraction prompt.');
    await group.getByRole('button', { name: 'Reset to default' }).click();
    await expect(prompt).toHaveValue(EXTRACT_PROMPT);

    await prompt.fill('Custom extraction prompt.');
    await saveButton(page).click();

    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0].prompts.extract).toBe('Custom extraction prompt.');
  });

  test('AC-120 сервер без промпта извлечения: поле скрыто и не отправляется', async ({ page }) => {
    const state = adminState();
    const saved = await stubAdmin(page, { state });
    await page.goto(ADMIN_PATH);

    await expect(promptGroup(page, 'System prompt')).toBeVisible();
    await expect(promptGroup(page, 'Extract facts prompt')).toBeHidden();
    await field(page, 'Window, tokens').fill('3000');
    await saveButton(page).click();

    await expect.poll(() => saved.length).toBe(1);
    expect(saved[0].prompts).not.toHaveProperty('extract');
  });
});
