// Приёмочные тесты API: ответы gpt-oss-20b (US-37, US-39).
// Спецификация: docs/specs/reply-model.md, ADR-0015. Утверждены инженером 2026-12-26.
// Изменять только по явному запросу инженера (DEV-03).

import { reset } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp as app } from '../../support/session.js';
import { env } from 'cloudflare:workers';
import {
  API,
  chat,
  expectProblem,
  history,
  inputsOf,
  modelSummary,
  request,
  scriptedAi,
} from '../support/api.js';
import { PAIR_REPLY, logEvents, searchResults, sql, useSmallWindow } from '../support/memory.js';
import {
  GPT_ID,
  REASONING,
  gptAnswer,
  gptCompletion,
  gptSearch,
  modelsOf,
  useGpt,
} from '../support/reply-model.js';

beforeEach(() => useGpt());
afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

const send = (reply) => request(scriptedAi({ replies: [reply] }), { text: 'Hello' });

describe('gpt-oss-20b: ответ', () => {
  it('AC-172 рассуждений нет в ответе, истории, хранилище и журнале', async () => {
    const logs = ['log', 'warn', 'error'].map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );

    const id = await chat(scriptedAi({ replies: [gptAnswer('Hi!')] }), ['Hello']);

    const seen = [
      await (await history(id)).text(),
      JSON.stringify(await sql(id, 'SELECT * FROM pairs')),
      JSON.stringify(await sql(id, 'SELECT * FROM state')),
      ...logs.flatMap((spy) => logEvents(spy)).map((entry) => JSON.stringify(entry)),
    ];
    expect(seen.join('\n')).toContain('Hi!');
    expect(seen.join('\n')).not.toContain(REASONING);
  });

  it('AC-175 поиск в истории: найденное попадает во второй вызов', async () => {
    await useSmallWindow();
    const early = scriptedAi({
      replies: [gptAnswer(PAIR_REPLY)],
      summaries: [modelSummary('Small talk.')],
    });
    const id = await chat(early, [
      'question 01',
      'My project is called Falcon',
      ...['question 03', 'question 04', 'question 05'],
    ]);
    const ai = scriptedAi({ replies: [gptSearch('project called'), gptAnswer('Falcon.')] });

    await chat(ai, ['What was my project called?'], id);

    // Дальше может идти фоновое сжатие, его выполняет Llama 4 Scout.
    expect(modelsOf(ai).slice(0, 2)).toEqual([GPT_ID, GPT_ID]);
    expect(searchResults(inputsOf(ai)[1])[0].content).toContain('Falcon');
  });

  it('AC-179 образец точности счёта токенов не пишется, предупреждения нет', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});

    expect((await send(gptAnswer('Hi!'))).status).toBe(200);

    const accuracy = await (await app.request(`${API}/admin/token-accuracy`, {}, env)).json();
    expect(accuracy.samples).toBe(0);
    expect(logEvents(log).map(({ event }) => event)).not.toContain('tokens.accuracy_drift');
  });
});

describe('gpt-oss-20b: сбой', () => {
  it('AC-173 модель недоступна: 503, Llama 4 Scout не вызывается', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const ai = scriptedAi({ replies: [new Error('3040: out of capacity')] });

    await expectProblem(await request(ai, { text: 'Hello' }), 503, 'MODEL_UNAVAILABLE');

    expect(modelsOf(ai)).toEqual([GPT_ID]);
  });

  it.each([
    ['пустой', null],
    ['обрезанный', '{"reply":"Hel'],
  ])('AC-174 %s ответ дважды: 502', async (_, content) => {
    const ai = scriptedAi({ replies: [gptCompletion(content)] });

    await expectProblem(await request(ai, { text: 'Hello' }), 502, 'MODEL_BAD_OUTPUT');

    expect(modelsOf(ai)).toEqual([GPT_ID, GPT_ID]);
  });
});
