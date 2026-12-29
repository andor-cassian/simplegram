// Приёмочные тесты API: третья модель ответа, Gemma 4 26B (US-68).
// Спецификация: docs/specs/reply-model.md, ADR-0015. Добавлены с разрешения инженера.
// Изменять только по явному запросу инженера (DEV-03).

import { reset } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adminState, putSettings } from '../support/admin.js';
import { chat, expectProblem, history, inputsOf, request, scriptedAi } from '../support/api.js';
import { logEvents, sql } from '../support/memory.js';
import {
  REASONING,
  gptAnswer as completionAnswer,
  gptCompletion as completion,
  modelsOf,
  saveModel,
} from '../support/reply-model.js';

const ID = 'gemma-4-26b';
const ADDRESS = '@cf/google/gemma-4-26b-a4b-it';
const NAME = 'Google Gemma 4 26B';

afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

async function useGemma() {
  const response = await saveModel({ activeModel: ID });
  if (response.status !== 200) throw new Error(`settings: ${response.status}`);
}

describe('US-68. Gemma 4 26B в списке моделей', () => {
  it('AC-275 модель есть в списке с ценой, включена по-прежнему Llama 4 Scout', async () => {
    const state = await adminState();

    expect(state.activeModel).toBe('llama-4-scout');
    expect(state.replyModels.map(({ id }) => id)).toEqual(['llama-4-scout', 'gpt-oss-20b', ID]);
    expect(state.replyModels.at(-1)).toMatchObject({
      name: NAME,
      inputNeuronsPerMillion: 9091,
      outputNeuronsPerMillion: 27273,
    });
  });

  it('AC-276 страница до релиза не присылает Gemma: сохранение проходит, её настройки прежние', async () => {
    const { version, values, prompts, models } = await adminState();
    const own = models[ID];
    const changed = { ...own, values: { ...own.values, replyTemperature: 0.7 } };
    const first = await putSettings({
      ...{ version, values, prompts },
      models: { ...models, [ID]: changed },
    });
    expect(first.status).toBe(200);

    const response = await putSettings({
      ...{ version: version + 1, values, prompts },
      models: { 'gpt-oss-20b': models['gpt-oss-20b'] },
    });

    expect(response.status).toBe(200);
    expect((await response.json()).models[ID]).toEqual(changed);
  });

  it('AC-277 самые длинные промпты всех моделей сохраняются', async () => {
    const { version, values, prompts, models } = await adminState();
    const long = (text) => text.padEnd(3000, ' word');
    const longModels = Object.fromEntries(
      Object.entries(models).map(([id, own]) => [
        id,
        {
          values: { ...own.values, promptBudgetTokens: 12_000 },
          prompts: { system: long('System') },
        },
      ]),
    );
    const longPrompts = Object.fromEntries(
      Object.entries(prompts).map(([name, text]) => [name, long(text)]),
    );

    const response = await putSettings({
      ...{ version, prompts: longPrompts, models: longModels },
      values: { ...values, promptBudgetTokens: 12_000 },
    });

    expect(response.status).toBe(200);
  });
});

describe('US-68. Отвечает Gemma 4 26B', () => {
  it('AC-278 новый разговор ведёт Gemma, у ответа её название', async () => {
    await useGemma();
    const ai = scriptedAi({ replies: [completionAnswer('Hi!')] });

    const response = await request(ai, { text: 'Hello' });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ reply: 'Hi!', model: NAME });
    expect(modelsOf(ai)).toEqual([ADDRESS]);
    expect(inputsOf(ai)[0].chat_template_kwargs).toEqual({ enable_thinking: false });
  });

  it('AC-279 рассуждений нет в истории, хранилище и журнале', async () => {
    await useGemma();
    const logs = ['log', 'warn', 'error'].map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );

    const id = await chat(scriptedAi({ replies: [completionAnswer('Hi!')] }), ['Hello']);

    const seen = [
      await (await history(id)).text(),
      JSON.stringify(await sql(id, 'SELECT * FROM pairs')),
      JSON.stringify(await sql(id, 'SELECT * FROM state')),
      ...logs.flatMap((spy) => logEvents(spy)).map((entry) => JSON.stringify(entry)),
    ].join('\n');
    expect(seen).toContain('Hi!');
    expect(seen).not.toContain(REASONING);
  });

  it('AC-280 модель недоступна: 503, другая модель не вызывается', async () => {
    await useGemma();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const ai = scriptedAi({ replies: [new Error('3040: out of capacity')] });

    await expectProblem(await request(ai, { text: 'Hello' }), 503, 'MODEL_UNAVAILABLE');

    expect(modelsOf(ai)).toEqual([ADDRESS]);
  });

  it('AC-281 обрезанный ответ дважды: 502', async () => {
    await useGemma();
    const ai = scriptedAi({ replies: [completion('{"reply":"Hel')] });

    await expectProblem(await request(ai, { text: 'Hello' }), 502, 'MODEL_BAD_OUTPUT');

    expect(modelsOf(ai)).toEqual([ADDRESS, ADDRESS]);
  });
});
