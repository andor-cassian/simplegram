// Приёмочные тесты API этапа 8: раннее сжатие по порогу заполнения промпта.
// Спецификация: docs/specs/early-compression.md, ADR-0010. Изменять только по явному запросу
// инженера (DEV-03). Тесты добавлены с разрешения инженера 2026-12-17.
//
// Числа токенов задаются эмодзи (support/tokens.js): ответ из 900 эмодзи-токенов даёт пару около
// 910 токенов. Системный промпт по умолчанию — 329 токенов, подгрузка по умолчанию — 500.

import { env } from 'cloudflare:workers';
import { reset, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import systemPrompt from '../../prompts/web-chat/llama-4-scout/system.md';
import summarizePrompt from '../../prompts/web-chat/all-models/summarize.md';
import compactPrompt from '../../prompts/web-chat/all-models/compact.md';
import {
  modelAnswer,
  modelSummary,
  inputsOf,
  isSummaryCall,
  scriptedAi,
  chat,
  numbered,
  expectProblem,
} from './support/api.js';
import { DEFAULT_VALUES, adminState, putSettings, saveSettings } from './support/admin.js';
import { emojiTokens } from './support/tokens.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

// Журнал: info и warn — console.log, error — console.error (platform/logger.js).
function captureLog() {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  return (name = 'request.completed') =>
    log.mock.calls
      .map(([line]) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter((entry) => entry?.event === name);
}

const summaryCalls = (ai) => inputsOf(ai).filter(isSummaryCall);
const pairAi = () =>
  scriptedAi({
    replies: [modelAnswer(emojiTokens(900))],
    summaries: [modelSummary('The visitor asked numbered questions.')],
  });

async function saved(values) {
  const response = await saveSettings({ values });
  expect(response.status).toBe(200);
}

async function seedSettings(values) {
  const settings = env.SETTINGS.get(env.SETTINGS.idFromName('global'));
  await runInDurableObject(settings, (_, state) =>
    state.storage.put({
      state: {
        version: 4,
        updatedAt: '2026-12-17T10:00:00.000Z',
        values,
        prompts: {
          system: systemPrompt.trim(),
          summarize: summarizePrompt.trim(),
          compact: compactPrompt.trim(),
        },
      },
      changes: [],
    }),
  );
}

const withoutThreshold = () => {
  const values = { ...DEFAULT_VALUES };
  delete values.compressAtPercent;
  return values;
};

describe('US-21. Раннее сжатие', () => {
  it('AC-96 фолд по порогу, хотя окно меньше своего бюджета', async () => {
    // Бюджет окна 6 000: окно из пяти пар (~4 550) в него помещается, а промпт с подгрузкой
    // по наибольшему размеру (~5 400) больше порога 60 % от 8 000 = 4 800.
    await saved({ windowMaxTokens: 6000 });
    const completed = captureLog();
    const ai = pairAi();
    const id = await chat(ai, numbered(1, 5));
    expect(summaryCalls(ai)).toHaveLength(0);
    ai.run.mockClear();

    await chat(ai, ['question 06'], id);

    const [fold] = summaryCalls(ai);
    expect(fold).toBeDefined();
    expect(JSON.stringify(fold.messages)).toContain('question 01');
    const last = completed().at(-1);
    expect(last).toMatchObject({ memoryStep: 'fold', memoryTrigger: 'threshold' });
    // После фолда в окне не больше 2 000 токенов и новая пара (~910). Сжатие идёт после ответа,
    // поэтому размер окна — в событии memory.compressed (FR-135, изменено с разрешения инженера 2026-12-25).
    expect(completed('memory.compressed').at(-1).windowTokens).toBeLessThanOrEqual(2000 + 1000);
  });

  it('AC-97 ниже порога сжатия нет', async () => {
    await saved({ windowMaxTokens: 6000 });
    const completed = captureLog();
    const ai = pairAi();

    await chat(ai, numbered(1, 5));

    expect(summaryCalls(ai)).toHaveLength(0);
    const last = completed().at(-1);
    expect(last.memoryStep).toBe('reply');
    expect(last).not.toHaveProperty('memoryTrigger');
    expect(last.promptFillPercent).toBeLessThanOrEqual(60);
  });

  it('AC-98 окно больше своего бюджета при промпте ниже порога', async () => {
    // Подгрузка выключена, порог 70 % = 5 600: окно из пяти пар (~4 550) больше 4 000, а промпт — нет.
    await saved({ recallTokens: 0, compressAtPercent: 70 });
    const completed = captureLog();
    const ai = pairAi();

    await chat(ai, numbered(1, 6));

    expect(summaryCalls(ai)).toHaveLength(1);
    expect(completed().at(-1)).toMatchObject({ memoryStep: 'fold', memoryTrigger: 'window' });
  });

  it('AC-99 компактинг, если промпт больше бюджета', async () => {
    // Пара — около 4 000 токенов: две пары и системный промпт больше бюджета 8 000.
    const completed = captureLog();
    const ai = scriptedAi({
      replies: [modelAnswer(emojiTokens(4000))],
      summaries: [modelSummary('Compact summary.')],
    });

    await chat(ai, ['long-1', 'long-2', 'long-3']);

    expect(completed().at(-1)).toMatchObject({ memoryStep: 'compact', memoryTrigger: 'budget' });
  });

  it('AC-100 фолд невозможен: в окне одна пара', async () => {
    // Одна пара ~4 010 токенов: промпт больше порога 50 % = 4 000, но меньше бюджета; свернуть нечего.
    // Порог снижен: без поиска его резерв в промпт не входит (FR-133, изменено с разрешения инженера 2026-12-25).
    await saved({ compressAtPercent: 50 });
    const completed = captureLog();
    const ai = scriptedAi({ replies: [modelAnswer(emojiTokens(4000))] });

    await chat(ai, ['long-1', 'long-2']);

    expect(summaryCalls(ai)).toHaveLength(0);
    const last = completed().at(-1);
    expect(last.memoryStep).toBe('reply');
    expect(last.promptFillPercent).toBeGreaterThan(50);
  });

  it('AC-101 журнал: заполнение промпта до сжатия в процентах бюджета', async () => {
    await saved({ windowMaxTokens: 6000 });
    const completed = captureLog();

    await chat(pairAi(), numbered(1, 6));

    const fills = completed().map(({ promptFillPercent }) => promptFillPercent);
    expect(fills.every(Number.isInteger)).toBe(true);
    // Заполнение растёт с окном до фолда: шестое сообщение — больше порога, но не больше 70 %.
    expect(fills[4]).toBeGreaterThan(fills[0]);
    expect(fills[5]).toBeGreaterThan(60);
    expect(fills[5]).toBeLessThanOrEqual(70);
  });
});

describe('US-22. Порог в админке', () => {
  it('AC-102 порог по умолчанию 60, сохранённое значение действует', async () => {
    expect((await adminState()).values.compressAtPercent).toBe(60);
    // Порог 50 % = 4 000: пять пар (~4 550) с подгрузкой уже больше порога.
    await saved({ windowMaxTokens: 6000, compressAtPercent: 50 });
    const completed = captureLog();

    await chat(pairAi(), numbered(1, 5));

    expect(completed().some(({ memoryTrigger }) => memoryTrigger === 'threshold')).toBe(true);
    const state = await adminState();
    expect(state.changes[0].fields).toContainEqual({
      field: 'values.compressAtPercent',
      from: 60,
      to: 50,
    });
  });

  it.each([45, 75])('AC-103 порог %s отклоняется', async (value) => {
    const before = await adminState();

    const response = await saveSettings({ values: { compressAtPercent: value } });

    const problem = await expectProblem(response, 400, 'VALIDATION_ERROR');
    expect(problem.field).toBe('values.compressAtPercent');
    expect((await adminState()).version).toBe(before.version);
  });

  it('AC-104 окно после фолда не помещается под порогом', async () => {
    // 329 + 500 + 3 000 + 400 + 500 + 100 = 4 829 > 50 % от 8 000 = 4 000.
    const before = await adminState();

    const response = await saveSettings({
      values: { compressAtPercent: 50, windowAfterFoldTokens: 3000 },
    });

    const problem = await expectProblem(response, 400, 'VALIDATION_ERROR');
    expect(problem.field).toBe('values.windowAfterFoldTokens');
    expect(problem.detail).toMatch(/\d/);
    expect((await adminState()).version).toBe(before.version);
  });

  it('AC-105 настройки без порога: 60 при чтении, прежнее значение при сохранении без поля', async () => {
    await seedSettings(withoutThreshold());
    expect((await adminState()).values.compressAtPercent).toBe(60);

    await saved({ compressAtPercent: 55 });
    const state = await adminState();
    const response = await putSettings({
      version: state.version,
      values: withoutThreshold(),
      prompts: state.prompts,
    });

    expect(response.status).toBe(200);
    expect((await response.json()).values.compressAtPercent).toBe(55);
  });

  it('AC-105 сохранённые настройки вне правила порога читаются без сброса (FM-047)', async () => {
    const values = { ...DEFAULT_VALUES, compressAtPercent: 50, windowAfterFoldTokens: 3000 };
    await seedSettings(values);

    const state = await adminState();

    expect(state.version).toBe(4);
    expect(state.values).toEqual(values);
  });
});
