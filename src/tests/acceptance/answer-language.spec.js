// Приёмочные тесты страницы: сообщения на любом языке (US-34).
// Спецификация: docs/specs/answer-language.md. Критерии и тесты утверждены инженером 2026-12-26.
// Изменять только по явному запросу инженера (DEV-03).

import { test, expect } from '@playwright/test';
import { send, stubModelReply, stubProblem, systemMessages, userMessages } from './support/page.js';

test.describe('US-34. Сообщения на языке посетителя', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('AC-156 сбой: текст сохраняется, подписи на английском', async ({ page }) => {
    await stubProblem(page, 503, 'MODEL_UNAVAILABLE');
    await send(page, 'Привет, как дела?');

    const message = userMessages(page).last();
    await expect(message).toContainText('Привет, как дела?');
    await expect(message).toContainText('Not sent');

    await stubModelReply(page, 'Привет! Всё хорошо.');
    await message.getByRole('button', { name: 'Retry' }).click();
    await expect(systemMessages(page)).toContainText('Привет! Всё хорошо.');
  });
});
