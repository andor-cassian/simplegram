// Приёмочные тесты API: свои настройки у каждой модели (US-37, US-40).
// Спецификация: docs/specs/reply-model.md, ADR-0015. Утверждены инженером 2026-12-26.
// Изменять только по явному запросу инженера (DEV-03).

import { env } from 'cloudflare:workers';
import { reset, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it } from 'vitest';
import gptSystemPrompt from '../../../prompts/web-chat/gpt-oss-20b/system.md';
import { adminSettingsSchema } from '../../../contracts/generated/simplegram.js';
import { adminState, putSettings, readAdmin, saveSettings } from '../support/admin.js';
import { chat, expectProblem, inputsOf, scriptedAi } from '../support/api.js';
import { gptAnswer, saveModel, useGpt } from '../support/reply-model.js';

afterEach(reset);

const gptOf = (state) => state.models['gpt-oss-20b'];

describe('US-37. Сохранение модели', () => {
  it('AC-166 включённая модель сохраняется и попадает в журнал изменений', async () => {
    const response = await saveModel({ activeModel: 'gpt-oss-20b' });

    expect(response.status).toBe(200);
    const state = adminSettingsSchema.parse(await (await readAdmin()).json());
    expect(state.activeModel).toBe('gpt-oss-20b');
    expect(state.changes[0].fields).toEqual([
      { field: 'activeModel', from: 'llama-4-scout', to: 'gpt-oss-20b' },
    ]);
  });

  it('AC-167 неизвестная модель: 400, настройки не меняются', async () => {
    const { version, values, prompts } = await adminState();

    const response = await putSettings({ version, values, prompts, activeModel: 'unknown' });

    await expectProblem(response, 400, 'VALIDATION_ERROR');
    expect(await adminState()).toMatchObject({ version, activeModel: 'llama-4-scout' });
  });
});

describe('US-40. Настройки моделей независимы', () => {
  it('AC-182 правка gpt-oss-20b не меняет вызовы Llama 4 Scout', async () => {
    await saveModel({ values: { replyTemperature: 0.9 }, prompts: { system: 'GPT ONLY' } });
    const ai = scriptedAi();

    await chat(ai, ['Hello']);

    const [input] = inputsOf(ai);
    expect(input.temperature).toBe(0.3);
    expect(input.messages[0].content).not.toContain('GPT ONLY');
  });

  it('AC-182 gpt-oss-20b работает со своими промптом, температурой и длиной ответа', async () => {
    await useGpt({
      values: { replyTemperature: 0.9, replyMaxTokens: 200 },
      prompts: { system: 'GPT ONLY' },
    });
    const ai = scriptedAi({ replies: [gptAnswer('Hi!')] });

    await chat(ai, ['Hello']);

    const [input] = inputsOf(ai);
    expect(input.temperature).toBe(0.9);
    // К длине ответа добавлен запас 400 токенов на рассуждения (FR-152).
    expect(input.max_tokens).toBe(600);
    expect(input.messages[0].content).toBe('GPT ONLY');
  });

  it('AC-183 настройки до релиза: Llama 4 Scout без изменений, у gpt-oss-20b копия', async () => {
    await saveSettings({ values: { replyTemperature: 0.7 }, prompts: { system: 'My rules' } });
    await runInDurableObject(
      env.SETTINGS.get(env.SETTINGS.idFromName('global')),
      async (_, state) => {
        const { version, updatedAt, values, prompts } = await state.storage.get('state');
        await state.storage.put('state', { version, updatedAt, values, prompts });
      },
    );

    const state = await adminState();

    expect(state).toMatchObject({
      values: { replyTemperature: 0.7 },
      prompts: { system: 'My rules' },
    });
    expect(gptOf(state)).toMatchObject({
      values: { replyTemperature: 0.7 },
      prompts: { system: 'My rules' },
    });
  });

  it('AC-184 бюджет gpt-oss-20b меньше нужного: 400 с названием модели, ничего не сохранено', async () => {
    const { version } = await adminState();

    const response = await saveModel({
      activeModel: 'gpt-oss-20b',
      values: { promptBudgetTokens: 2000 },
    });

    const problem = await expectProblem(response, 400, 'VALIDATION_ERROR');
    expect(problem.field).toBe('models.gpt-oss-20b.values.promptBudgetTokens');
    expect(problem.detail).toMatch(
      /^OpenAI GPT-OSS 20B: Prompt budget must be at least \d+ tokens/,
    );
    expect(await adminState()).toMatchObject({ version, activeModel: 'llama-4-scout' });
  });

  it('AC-185 значение для сброса промпта — файл своей модели', async () => {
    const { replyModels, defaults } = await adminState();
    const [llama, gpt] = replyModels;

    expect(gpt.defaults.prompts.system).toBe(gptSystemPrompt.trim());
    expect(llama.defaults.prompts.system).toBe(defaults.prompts.system);
  });
});
