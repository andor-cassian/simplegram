// Приёмочные тесты API: какая модель отвечает в разговоре (US-37, US-38, US-39).
// Спецификация: docs/specs/reply-model.md, ADR-0015. Утверждены инженером 2026-12-26.
// Изменять только по явному запросу инженера (DEV-03).

import { env } from 'cloudflare:workers';
import { reset, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { saveSettings } from '../support/admin.js';
import {
  chat,
  chatWithFacts,
  history,
  inputsOf,
  isExtractCall,
  isSummaryCall,
  modelAnswer,
  numbered,
  request,
  scriptedAi,
} from '../support/api.js';
import {
  PAIR_REPLY,
  completedEvent,
  conversationStub,
  logEvents,
  useSmallWindow,
} from '../support/memory.js';
import {
  GPT_ID,
  LLAMA_ID,
  gptAnswer,
  modelsOf,
  saveModel,
  useGpt,
} from '../support/reply-model.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

describe('US-37. Модель включают в админке', () => {
  it('AC-168 настройки сохранены до релиза: отвечает Llama 4 Scout', async () => {
    await saveSettings();
    await runInDurableObject(
      env.SETTINGS.get(env.SETTINGS.idFromName('global')),
      async (_, state) => {
        const { activeModel, models, ...old } = await state.storage.get('state');
        expect([activeModel, models]).not.toContain(undefined);
        await state.storage.put('state', old);
      },
    );
    const ai = scriptedAi();

    await chat(ai, ['Hello']);

    expect(modelsOf(ai)).toEqual([LLAMA_ID]);
  });
});

describe('US-38. Разговор ведёт одна модель', () => {
  it('AC-169 новый разговор берёт включённую модель', async () => {
    await useGpt();
    const ai = scriptedAi({ replies: [gptAnswer('Hi!')] });

    const response = await request(ai, { text: 'Hello' });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ reply: 'Hi!', model: 'OpenAI GPT-OSS 20B' });
    expect(modelsOf(ai)).toEqual([GPT_ID]);
  });

  it('AC-170 включение другой модели не меняет начатый разговор', async () => {
    const id = await chat(scriptedAi(), ['Hello']);
    await useGpt();
    const ai = scriptedAi({ replies: [modelAnswer('Still me')] });

    await chat(ai, ['Are you the same?'], id);

    expect(modelsOf(ai)).toEqual([LLAMA_ID]);
  });

  it('AC-170 разговор на gpt-oss-20b остаётся на ней после возврата к Llama 4 Scout', async () => {
    await useGpt();
    const id = await chat(scriptedAi({ replies: [gptAnswer('Hi!')] }), ['Hello']);
    await saveModel({ activeModel: 'llama-4-scout' });
    const ai = scriptedAi({ replies: [gptAnswer('Still me')] });

    await chat(ai, ['Are you the same?'], id);

    expect(modelsOf(ai)).toEqual([GPT_ID]);
  });

  it('AC-171 модели разговора нет в списке: отвечает модель по умолчанию, в журнале предупреждение', async () => {
    const id = await chat(scriptedAi(), ['Hello']);
    await runInDurableObject(conversationStub(id), (_, state) => {
      const [row] = state.storage.sql.exec("SELECT value FROM state WHERE key = 'meta'").toArray();
      const meta = JSON.stringify({ ...JSON.parse(row.value), model: 'removed-model' });
      state.storage.sql.exec("UPDATE state SET value = ? WHERE key = 'meta'", meta);
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const ai = scriptedAi();

    await chat(ai, ['Hello again'], id);

    expect(modelsOf(ai)).toEqual([LLAMA_ID]);
    expect(logEvents(log).map(({ event }) => event)).toContain('conversation.model_unknown');
  });

  it('AC-180 история называет модель разговора', async () => {
    await useGpt();
    const id = await chat(scriptedAi({ replies: [gptAnswer('Hi!')] }), ['Hello']);

    expect(await (await history(id)).json()).toMatchObject({ model: 'OpenAI GPT-OSS 20B' });
  });

  it('AC-176 сжатие и факты разговора на gpt-oss-20b выполняет Llama 4 Scout', async () => {
    await useSmallWindow();
    await useGpt();
    const ai = scriptedAi({ replies: [gptAnswer(PAIR_REPLY)] });

    await chatWithFacts(ai, numbered(1, 4));

    const used = { reply: new Set(), summary: new Set(), extract: new Set() };
    inputsOf(ai).forEach((input, index) => {
      const kind = isExtractCall(input) ? 'extract' : isSummaryCall(input) ? 'summary' : 'reply';
      used[kind].add(modelsOf(ai)[index]);
    });
    expect([...used.reply]).toEqual([GPT_ID]);
    expect([...used.summary]).toEqual([LLAMA_ID]);
    expect([...used.extract]).toEqual([LLAMA_ID]);
  });
});

describe('US-39. Модель в журнале', () => {
  it('AC-177 model.call и request.completed называют ответившую модель', async () => {
    await useGpt();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    await chat(scriptedAi({ replies: [gptAnswer('Hi!')] }), ['Hello']);

    const call = logEvents(log).find(({ event }) => event === 'model.call');
    expect(call.model).toBe(GPT_ID);
    expect(completedEvent(log).model).toBe(GPT_ID);
  });
});
