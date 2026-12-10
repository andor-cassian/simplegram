// Приёмочные тесты API админки, этап 4. Спецификация: docs/specs/admin.md.
// Изменять только по явному запросу инженера (DEV-03). Тесты добавлены с разрешения инженера 2026-12-10.

import { reset } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import compactPrompt from '../../prompts/web-chat/compact.md';
import summarizePrompt from '../../prompts/web-chat/summarize.md';
import systemPrompt from '../../prompts/web-chat/system.md';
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
    const id = await chat(scriptedAi(), numbered(1, 4));

    const saved = await saveSettings({ values: { windowMaxPairs: 4, foldPairs: 2 } });
    expect(saved.status).toBe(200);
    expect((await saved.json()).version).toBe(1);

    const ai = scriptedAi({ replies: [modelAnswer('ok')] });
    const response = await request(ai, { text: 'question 05', conversationId: id });

    expect(response.status).toBe(200);
    expect(inputsOf(ai).filter(isSummaryCall)).toHaveLength(1);
    const [replyInput] = replyInputs(ai);
    expect(userTexts(replyInput)).toEqual(['question 03', 'question 04', 'question 05']);
  });

  it('AC-40 значение вне границ: 400 с названием поля, настройки не меняются', async () => {
    const tooWide = await saveSettings({ values: { windowMaxPairs: 50 } });
    const problem = await expectProblem(tooWide, 400, 'VALIDATION_ERROR');
    expect(problem.field).toBe('values.windowMaxPairs');

    const badStep = await saveSettings({ values: { replyTemperature: 0.35 } });
    expect((await expectProblem(badStep, 400, 'VALIDATION_ERROR')).field).toBe(
      'values.replyTemperature',
    );

    const foldTooBig = await saveSettings({ values: { windowMaxPairs: 4, foldPairs: 4 } });
    expect((await expectProblem(foldTooBig, 400, 'VALIDATION_ERROR')).field).toBe(
      'values.foldPairs',
    );

    const state = await adminState();
    expect(state.version).toBe(0);
    expect(state.values).toEqual(DEFAULT_VALUES);
  });

  it('AC-41 бюджет промпта меньше системного промпта, сводки и сообщения', async () => {
    const response = await saveSettings({
      values: { promptBudgetChars: 4000, summaryMaxChars: 2000, maxMessageLength: 2000 },
      prompts: { system: 's'.repeat(1300) },
    });

    const problem = await expectProblem(response, 400, 'VALIDATION_ERROR');
    expect(problem.field).toBe('values.promptBudgetChars');
    expect(problem.detail).toContain('5500');
    expect((await adminState()).version).toBe(0);
  });

  it('AC-42 сохранение со старой версией получает 409, правки первой вкладки остаются', async () => {
    const opened = await adminState();
    const body = (windowMaxPairs) => ({
      version: opened.version,
      values: { ...opened.values, windowMaxPairs },
      prompts: opened.prompts,
    });

    expect((await putSettings(body(8))).status).toBe(200);
    await expectProblem(await putSettings(body(6)), 409, 'SETTINGS_CONFLICT');

    const state = await adminState();
    expect(state.version).toBe(1);
    expect(state.values.windowMaxPairs).toBe(8);
  });

  it('AC-46 длина сообщения посетителя берётся из настроек', async () => {
    expect((await saveSettings({ values: { maxMessageLength: 1500 } })).status).toBe(200);
    expect(publicSettingsSchema.parse(await (await publicSettings()).json())).toEqual({
      maxMessageLength: 1500,
      retentionDays: 7,
    });
    expect((await request(scriptedAi(), { text: 'a'.repeat(1200) })).status).toBe(200);

    expect((await saveSettings({ values: { maxMessageLength: 500 } })).status).toBe(200);
    const ai = scriptedAi();
    await expectProblem(await request(ai, { text: 'a'.repeat(600) }), 400, 'VALIDATION_ERROR');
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
    for (let saved = 1; saved <= 10; saved += 1) {
      const response = await saveSettings({ values: { windowMaxPairs: 10 - (saved % 2) } }, { ip });
      expect(response.status).toBe(200);
    }

    const response = await saveSettings({ values: { windowMaxPairs: 3 } }, { ip });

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
    expect(inputsOf(ai)[0].messages[0]).toEqual({ role: 'system', content: prompt });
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
    await saveSettings({ values: { windowMaxPairs: 6 }, prompts: { summarize: newPrompt } });

    const [first] = (await adminState()).changes;
    expect(first.version).toBe(1);
    expect(first.fields).toEqual(
      expect.arrayContaining([
        { field: 'values.windowMaxPairs', from: 10, to: 6 },
        { field: 'prompts.summarize', from: summarizePrompt.trim(), to: newPrompt },
      ]),
    );

    for (let saved = 0; saved < 20; saved += 1) {
      await saveSettings({ values: { windowMaxPairs: 7 - (saved % 2) } });
    }
    const state = await adminState();
    expect(state.changes).toHaveLength(20);
    expect(state.changes[0].version).toBe(21);
    expect(JSON.stringify(state)).not.toMatch(/203\.0\.\d+\.\d+/);
  });
});
