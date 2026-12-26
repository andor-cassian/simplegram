// Приёмочные тесты API этапа 9: бюджет фактов и промпт извлечения в админке (US-27).
// Спецификация: docs/specs/pinned-facts.md, ADR-0011. Изменять только по явному запросу
// инженера (DEV-03). Тесты добавлены с разрешения инженера 2026-12-21.
//
// Извлечение фактов идёт в фоне после ответа (FR-96): тесты передают ExecutionContext и ждут
// фоновую работу (chatWithFacts).

import { env } from 'cloudflare:workers';
import { reset, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import compactPrompt from '../../prompts/web-chat/all-models/compact.md';
import extractPrompt from '../../prompts/web-chat/all-models/extract-facts.md';
import summarizePrompt from '../../prompts/web-chat/all-models/summarize.md';
import systemPrompt from '../../prompts/web-chat/llama-4-scout/system.md';
import {
  chatWithFacts,
  expectProblem,
  inputsOf,
  isExtractCall,
  modelFacts,
  scriptedAi,
} from './support/api.js';
import { DEFAULT_VALUES, adminState, putSettings, saveSettings } from './support/admin.js';
import { pinnedBlock, replyInputs } from './support/memory.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

const ANNA = { kind: 'visitor', text: 'The visitor is called Anna.' };

const extractInputs = (ai) => inputsOf(ai).filter(isExtractCall);
const lastAnswer = (ai) =>
  replyInputs(ai)
    .filter((input) => !isExtractCall(input))
    .at(-1);

async function saved(values) {
  const response = await saveSettings({ values });
  expect(response.status).toBe(200);
}

describe('US-27. Бюджет фактов и промпт извлечения в админке', () => {
  it('AC-118 бюджет фактов: 300 по умолчанию, 0 выключает блок, извлечение продолжается', async () => {
    const state = await adminState();
    expect(state.values.pinnedFactsTokens).toBe(300);
    expect(state.bounds.pinnedFactsTokens).toMatchObject({ min: 0, max: 1000 });
    const ai = scriptedAi({ extractions: [modelFacts([ANNA]), modelFacts([])] });
    const id = await chatWithFacts(ai, ['My name is Anna.']);

    await saved({ pinnedFactsTokens: 0 });
    await chatWithFacts(ai, ['What is my name?'], id);

    expect(pinnedBlock(lastAnswer(ai))).toBeUndefined();
    expect(extractInputs(ai)).toHaveLength(2);
    const { changes } = await adminState();
    expect(JSON.stringify(changes[0])).toContain('values.pinnedFactsTokens');
  });

  it('AC-119 неверный бюджет фактов: 400 с полем values.pinnedFactsTokens', async () => {
    for (const value of [-1, 1001]) {
      const before = await adminState();
      const problem = await expectProblem(
        await saveSettings({ values: { pinnedFactsTokens: value } }),
        400,
        'VALIDATION_ERROR',
      );
      expect(JSON.stringify(problem)).toContain('values.pinnedFactsTokens');
      expect((await adminState()).version).toBe(before.version);
    }
  });

  it('AC-120 настройки до этапа 9 и промпт извлечения в админке', async () => {
    const values = { ...DEFAULT_VALUES };
    delete values.pinnedFactsTokens;
    const settings = env.SETTINGS.get(env.SETTINGS.idFromName('global'));
    await runInDurableObject(settings, (_, state) =>
      state.storage.put({
        state: {
          version: 5,
          updatedAt: '2026-12-20T10:00:00.000Z',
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

    const state = await adminState();
    expect(state.version).toBe(5);
    expect(state.values.pinnedFactsTokens).toBe(300);
    expect(state.prompts.extract).toBe(extractPrompt.trim());
    expect(state.promptTokens.extract).toBeGreaterThan(0);

    // Запрос без нового поля и промпта сохраняет действующие значения.
    const { extract, ...oldPrompts } = state.prompts;
    expect(extract).toBeDefined();
    const response = await putSettings({ version: 5, values, prompts: oldPrompts });
    expect(response.status).toBe(200);
    expect((await adminState()).values.pinnedFactsTokens).toBe(300);

    const custom = 'Extract the visitor facts as JSON. Custom prompt for AC-120.';
    expect((await saveSettings({ prompts: { extract: custom } })).status).toBe(200);
    const ai = scriptedAi();
    await chatWithFacts(ai, ['Hello']);
    expect(extractInputs(ai)[0].messages[0]).toEqual({ role: 'system', content: custom });
  });
});
