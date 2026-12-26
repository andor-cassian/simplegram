// Приёмочные тесты страницы: сообщения на любом языке (US-34).
// Спецификация: docs/specs/answer-language.md. Критерии и тесты утверждены инженером 2026-12-26.
// Изменять только по явному запросу инженера (DEV-03).

import { test, expect } from '@playwright/test';
import {
  messageInput,
  send,
  sendButton,
  stubModelReply,
  stubProblem,
  systemMessages,
  userMessages,
} from './support/page.js';

const QUESTION = 'ما هي عاصمة إيطاليا؟';
const REPLY = 'عاصمة إيطاليا هي روما.';

const directionOf = (locator) =>
  locator.evaluate((element) => window.getComputedStyle(element).direction);

test.describe('US-34. Сообщения на языке посетителя', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
  });

  test('AC-155 язык текста не объявлен английским, направление — по тексту', async ({ page }) => {
    await stubModelReply(page, REPLY);
    await send(page, QUESTION);

    const texts = [
      userMessages(page).getByText(QUESTION, { exact: true }),
      systemMessages(page).getByText(REPLY, { exact: true }),
    ];
    for (const text of texts) {
      await expect(text).toHaveAttribute('lang', '');
      await expect(text).toHaveAttribute('dir', 'auto');
      expect(await directionOf(text)).toBe('rtl');
    }
    await expect(systemMessages(page).getByText('AI', { exact: true })).toBeVisible();
    expect(await directionOf(systemMessages(page).getByText('AI', { exact: true }))).toBe('ltr');
    await expect(sendButton(page)).toBeVisible();
    await expect(messageInput(page)).toBeVisible();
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
