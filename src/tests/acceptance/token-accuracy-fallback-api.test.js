// Приёмочный тест этапа 7: запасной режим подсчёта не даёт образца (AC-86, FR-76).
// Спецификация: docs/specs/token-accuracy.md. Изменять только по явному запросу инженера (DEV-03).
// Тест добавлен с разрешения инженера 2026-12-17.
//
// Отдельный файл: подмена модуля словаря действует на весь файл.

import { env } from 'cloudflare:workers';
import { createExecutionContext, reset, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signedInApp as app } from '../support/session.js';
import { tokenAccuracySchema } from '../../contracts/generated/simplegram.js';
import { API, nextIp, scriptedAi } from './support/api.js';

// Словарь не открывается — так выглядит повреждённая таблица после выпуска.
vi.mock('../../platform/tokenizer/llama4.js', () => ({
  getLlama4Tokenizer: () => {
    throw new Error('tokenizer table is unavailable');
  },
}));

afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

const lines = (spy) =>
  spy.mock.calls
    .map(([line]) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean);

describe('US-18. Запасной режим', () => {
  it('AC-86 запасной режим: числа в журнале есть, образца и предупреждения нет', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ai = scriptedAi({
      replies: [{ response: { reply: 'ok' }, usage: { prompt_tokens: 360, completion_tokens: 8 } }],
    });
    const ctx = createExecutionContext();

    const response = await app.request(
      `${API}/messages`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': nextIp() },
        body: JSON.stringify({ text: 'Hello, are you there?' }),
      },
      { ...env, AI: ai },
      ctx,
    );
    await waitOnExecutionContext(ctx);

    expect(response.status).toBe(200);
    const all = [...lines(log), ...lines(errors)];
    const completed = all.filter(({ event }) => event === 'request.completed').at(-1);
    expect(completed).toMatchObject({ tokenizerExact: false, replyInputTokens: 360 });
    expect(completed.roughTokens).toBeGreaterThan(0);
    expect(all.some(({ event }) => event === 'tokens.accuracy_drift')).toBe(false);
    const accuracy = tokenAccuracySchema.parse(
      await (await app.request(`${API}/admin/token-accuracy`, {}, env)).json(),
    );
    expect(accuracy.samples).toBe(0);
  });
});
