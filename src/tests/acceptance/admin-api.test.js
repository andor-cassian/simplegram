// Приёмочные тесты API админки, этап 4. Спецификация: docs/specs/admin.md.
// Изменять только по явному запросу инженера (DEV-03). Тесты добавлены с разрешения инженера 2026-12-10.
// Этап 5 (docs/specs/tokens.md): параметры памяти и длина сообщения в токенах — тесты переписаны
// с разрешения инженера 2026-12-14. Этап 9 (docs/specs/pinned-facts.md): в AC-38 добавлен промпт
// extract с разрешения инженера 2026-12-21.

import { reset } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import compactPrompt from '../../prompts/web-chat/all-models/compact.md';
import extractPrompt from '../../prompts/web-chat/all-models/extract-facts.md';
import summarizePrompt from '../../prompts/web-chat/all-models/summarize.md';
import systemPrompt from '../../prompts/web-chat/llama-4-scout/system.md';
import { waitForWholeWindow } from '../support/session.js';
import { adminSettingsSchema, publicSettingsSchema } from '../../contracts/generated/simplegram.js';
import {
  DAY_MS,
  MODEL_ID,
  nextIp,
  modelAnswer,
  inputsOf,
  userTexts,
  isSummaryCall,
  scriptedAi,
  request,
  history,
  chat,
  numbered,
  expectProblem,
} from './support/api.js';
import { emojiTokens } from './support/tokens.js';
import {
  DEFAULT_VALUES,
  BOUNDS,
  readAdmin,
  adminState,
  publicSettings,
  putSettings,
  saveSettings,
} from './support/admin.js';

// Настройки — один общий объект: после каждого теста хранилище очищается, чтобы сохранённое
// в одном тесте не попадало в другой (изменение разрешено инженером, DEV-03).
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await reset();
});

const replyInputs = (ai) => inputsOf(ai).filter((input) => !isSummaryCall(input));

describe('US-08. Админка показывает параметры и промпты', () => {
  it('AC-38 настройки по умолчанию, границы, промпты из репозитория и параметры только для чтения', async () => {
    const response = await readAdmin();

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const state = adminSettingsSchema.parse(await response.json());
    expect(state.version).toBe(0);
    expect(state.values).toEqual(DEFAULT_VALUES);
    expect(state.defaults.values).toEqual(DEFAULT_VALUES);
    expect(state.prompts).toEqual({
      system: systemPrompt.trim(),
      summarize: summarizePrompt.trim(),
      compact: compactPrompt.trim(),
      extract: extractPrompt.trim(),
    });
    for (const [name, { min, max }] of Object.entries(BOUNDS)) {
      expect(state.bounds[name]).toMatchObject({ min, max });
    }
    expect(state.readOnly).toMatchObject({
      model: MODEL_ID,
      rateLimitRequests: 10,
      rateLimitPeriodSeconds: 60,
      historyMaxPairs: 100,
    });
    expect(state.changes).toEqual([]);
  });
});

describe('US-09. Параметры меняются без выпуска', () => {
  it('AC-39 новое окно действует со следующего сообщения: лишние пары сворачиваются фолдом', async () => {
    // Каждая пара — около 200 токенов: при окне по умолчанию 4 000 фолда нет.
    const id = await chat(scriptedAi({ replies: [modelAnswer(emojiTokens(200))] }), numbered(1, 4));

    const saved = await saveSettings({
      values: { windowMaxTokens: 500, windowAfterFoldTokens: 300 },
    });
    expect(saved.status).toBe(200);
    expect((await saved.json()).version).toBe(1);

    const ai = scriptedAi({ replies: [modelAnswer('ok')] });
    // Сжатие идёт после ответа (FR-127, изменено с разрешения инженера 2026-12-25).
    await chat(ai, ['question 05', 'question 06'], id);

    expect(inputsOf(ai).filter(isSummaryCall)).toHaveLength(1);
    expect(userTexts(replyInputs(ai).at(-1))).toEqual([
      'question 04',
      'question 05',
      'question 06',
    ]);
  });

  it('AC-40 значение вне границ: 400 с названием поля, настройки не меняются', async () => {
    const tooWide = await saveSettings({ values: { windowMaxTokens: 50_000 } });
    const problem = await expectProblem(tooWide, 400, 'VALIDATION_ERROR');
    expect(problem.field).toBe('values.windowMaxTokens');

    const badStep = await saveSettings({ values: { replyTemperature: 0.35 } });
    expect((await expectProblem(badStep, 400, 'VALIDATION_ERROR')).field).toBe(
      'values.replyTemperature',
    );

    const tooSmall = await saveSettings({ values: { maxMessageTokens: 50 } });
    expect((await expectProblem(tooSmall, 400, 'VALIDATION_ERROR')).field).toBe(
      'values.maxMessageTokens',
    );

    const state = await adminState();
    expect(state.version).toBe(0);
    expect(state.values).toEqual(DEFAULT_VALUES);
  });

  it('AC-41 бюджет промпта меньше системного промпта, сводки, окна и сообщения', async () => {
    // Системный промпт 2 000 токенов + сводка 500 + окно 1 000 + сообщение 400 + подгрузка 500
    // + 100 = 4 500 (подгрузка — этап 6, FR-65; изменено с разрешения инженера 2026-12-15).
    const response = await saveSettings({
      values: {
        promptBudgetTokens: 3000,
        windowMaxTokens: 1000,
        windowAfterFoldTokens: 500,
        summaryLengthTokens: 500,
        maxMessageTokens: 400,
      },
      prompts: { system: emojiTokens(2000) },
    });

    const problem = await expectProblem(response, 400, 'VALIDATION_ERROR');
    expect(problem.field).toBe('values.promptBudgetTokens');
    expect(problem.detail).toContain('4500');
    expect((await adminState()).version).toBe(0);
  });

  it('AC-42 сохранение со старой версией получает 409, правки первой вкладки остаются', async () => {
    const opened = await adminState();
    const body = (windowMaxTokens) => ({
      version: opened.version,
      values: { ...opened.values, windowMaxTokens },
      prompts: opened.prompts,
    });

    expect((await putSettings(body(3500))).status).toBe(200);
    await expectProblem(await putSettings(body(3000)), 409, 'SETTINGS_CONFLICT');

    const state = await adminState();
    expect(state.version).toBe(1);
    expect(state.values.windowMaxTokens).toBe(3500);
  });

  it('AC-46 длина сообщения посетителя берётся из настроек', async () => {
    expect((await saveSettings({ values: { maxMessageTokens: 600 } })).status).toBe(200);
    expect(publicSettingsSchema.parse(await (await publicSettings()).json())).toEqual({
      maxMessageLength: 1800,
      maxMessageTokens: 600,
      retentionDays: 7,
    });
    expect((await request(scriptedAi(), { text: emojiTokens(500) })).status).toBe(200);

    expect((await saveSettings({ values: { maxMessageTokens: 100 } })).status).toBe(200);
    const ai = scriptedAi();
    await expectProblem(await request(ai, { text: emojiTokens(200) }), 400, 'VALIDATION_ERROR');
    expect(ai.run).not.toHaveBeenCalled();
  });

  it('AC-47 срок хранения из настроек: разговор старше 3 дней не отдаётся', async () => {
    expect((await saveSettings({ values: { retentionDays: 3 } })).status).toBe(200);
    expect((await (await publicSettings()).json()).retentionDays).toBe(3);

    const id = await chat(scriptedAi(), ['Hello']);
    vi.useFakeTimers({ toFake: ['Date'] });

    vi.setSystemTime(Date.now() + 2 * DAY_MS);
    expect((await history(id)).status).toBe(200);

    vi.setSystemTime(Date.now() + DAY_MS + 1000);
    await expectProblem(await history(id), 404, 'CONVERSATION_NOT_FOUND');
  });

  it('AC-50 одиннадцатое сохранение за минуту с одного IP получает 429', async () => {
    const ip = nextIp();
    await waitForWholeWindow(3000);
    for (let saved = 1; saved <= 10; saved += 1) {
      const response = await saveSettings(
        { values: { windowMaxTokens: 4000 - (saved % 2) } },
        { ip },
      );
      expect(response.status).toBe(200);
    }

    const response = await saveSettings({ values: { windowMaxTokens: 3000 } }, { ip });

    await expectProblem(response, 429, 'RATE_LIMITED');
    expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect((await adminState()).version).toBe(10);
  });
});

describe('US-10. Промпты меняются в админке', () => {
  it('AC-43 новый системный промпт действует со следующего ответа', async () => {
    const prompt = 'Always answer in exactly one sentence.';
    expect((await saveSettings({ prompts: { system: prompt } })).status).toBe(200);

    const ai = scriptedAi();
    expect((await request(ai, { text: 'Hello' })).status).toBe(200);
    const { role, content } = inputsOf(ai)[0].messages[0];
    expect(role).toBe('system');
    // В новом разговоре искать нечего, описания инструмента нет (FR-133, изменено с разрешения инженера 2026-12-25).
    expect(content).toBe(prompt);
  });

  it('AC-43 пустой или слишком длинный промпт отклоняется', async () => {
    const empty = await saveSettings({ prompts: { system: '   ' } });
    expect((await expectProblem(empty, 400, 'VALIDATION_ERROR')).field).toBe('prompts.system');

    const long = await saveSettings({ prompts: { compact: 'c'.repeat(3001) } });
    expect((await expectProblem(long, 400, 'VALIDATION_ERROR')).field).toBe('prompts.compact');
  });

  it('AC-44 сброс к версии из репозитория', async () => {
    await saveSettings({ prompts: { system: 'Answer like a pirate.' } });
    const { defaults } = await adminState();

    expect((await saveSettings({ prompts: { system: defaults.prompts.system } })).status).toBe(200);

    expect((await adminState()).prompts.system).toBe(systemPrompt.trim());
  });

  it('AC-45 журнал изменений: поля «было → стало», не больше 20 записей, без IP', async () => {
    const newPrompt = 'Summarize the conversation in three facts.';
    await saveSettings({ values: { windowMaxTokens: 3000 }, prompts: { summarize: newPrompt } });

    const [first] = (await adminState()).changes;
    expect(first).toMatchObject({ version: 1, kind: 'saved' });
    expect(first.fields).toEqual(
      expect.arrayContaining([
        { field: 'values.windowMaxTokens', from: 4000, to: 3000 },
        { field: 'prompts.summarize', from: summarizePrompt.trim(), to: newPrompt },
      ]),
    );

    for (let saved = 0; saved < 20; saved += 1) {
      await saveSettings({ values: { windowMaxTokens: 3500 - (saved % 2) } });
    }
    const state = await adminState();
    expect(state.changes).toHaveLength(20);
    expect(state.changes[0].version).toBe(21);
    expect(JSON.stringify(state)).not.toMatch(/203\.0\.\d+\.\d+/);
  });
});
