// Приёмочный тест запасного режима подсчёта токенов, этап 5 (AC-60, FR-53). Спецификация: docs/specs/tokens.md.
// Изменять только по явному запросу инженера (DEV-03). Тест добавлен с разрешения инженера 2026-12-14.
//
// Отдельный файл: подмена модуля словаря действует на весь файл.

import { reset } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { scriptedAi, request } from './support/api.js';
import { adminState } from './support/admin.js';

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

const events = (spy) =>
  spy.mock.calls
    .map(([line]) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .map(({ event }) => event);

describe('US-14. Оценка токенов в журнале', () => {
  it('AC-60 токенизатор не загрузился: чат отвечает, в журнале tokenizer.fallback', async () => {
    const warnings = vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const ai = scriptedAi();

    const response = await request(ai, { text: 'Hello, are you there?' });

    expect(response.status).toBe(200);
    expect(ai.run).toHaveBeenCalledTimes(1);
    expect(events(warnings)).toContain('tokenizer.fallback');
  });

  it('AC-60 админка показывает длины промптов как оценку', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});

    const state = await adminState();

    expect(state.promptTokens.exact).toBe(false);
    expect(state.promptTokens.system).toBeGreaterThan(0);
  });
});
