// Приёмочные тесты API этапа 7: точность подсчёта токенов. Спецификация: docs/specs/token-accuracy.md.
// Изменять только по явному запросу инженера (DEV-03). Тесты добавлены с разрешения инженера 2026-12-17.
//
// Образец пишется после ответа посетителю (waitUntil, FR-77), поэтому запросы этого файла передают
// свой ExecutionContext и дожидаются его. Числа токенизатора тесты не считают сами: сначала узнают
// promptTokens того же промпта из журнала, затем задают модели нужный usage.prompt_tokens.

import { env } from 'cloudflare:workers';
import { createExecutionContext, reset, waitOnExecutionContext } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signedInApp as app } from '../support/session.js';
import { tokenAccuracySchema } from '../../contracts/generated/simplegram.js';
import {
  API,
  modelAnswer,
  modelSummary,
  nextIp,
  scriptedAi,
  expectProblem,
} from './support/api.js';
import { saveSettings } from './support/admin.js';
import { emojiTokens } from './support/tokens.js';

afterEach(async () => {
  vi.restoreAllMocks();
  await reset();
});

const QUESTION = 'Hello! What is a Durable Object in Cloudflare?';
const TOKEN_ACCURACY = `${API}/admin/token-accuracy`;

const usageAnswer = (promptTokens, reply = 'ok') => ({
  response: { reply },
  usage: { prompt_tokens: promptTokens, completion_tokens: 8 },
});

// Сообщение с ExecutionContext: ответ возвращается после завершения фоновой записи.
async function send(ai, body, testEnv = env) {
  const ctx = createExecutionContext();
  const response = await app.request(
    `${API}/messages`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': nextIp() },
      body: JSON.stringify(body),
    },
    { ...testEnv, AI: ai },
    ctx,
  );
  await waitOnExecutionContext(ctx);
  return response;
}

async function chatIn(ai, texts) {
  let id;
  for (const text of texts) {
    const response = await send(ai, id ? { text, conversationId: id } : { text });
    expect(response.status).toBe(200);
    id = (await response.json()).conversationId;
  }
  return id;
}

const readAccuracy = () => app.request(TOKEN_ACCURACY, {}, env);
const accuracy = async () => tokenAccuracySchema.parse(await (await readAccuracy()).json());

// Журнал: info и warn — console.log, error — console.error (platform/logger.js).
function captureLog() {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  const lines = () =>
    [...log.mock.calls, ...errors.mock.calls]
      .map(([line]) => {
        try {
          return JSON.parse(line);
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  return {
    events: (name) => lines().filter(({ event }) => event === name),
    completed: () => lines().filter(({ event }) => event === 'request.completed'),
  };
}

// promptTokens первого сообщения нового разговора с текстом QUESTION.
async function promptTokensOfQuestion() {
  const log = captureLog();
  await chatIn(scriptedAi({ replies: [usageAnswer(40)] }), [QUESTION]);
  const tokens = log.completed().at(-1).promptTokens;
  vi.restoreAllMocks();
  await reset();
  return tokens;
}

describe('US-18. Три числа в журнале ответа', () => {
  it('AC-82 журнал ответа содержит грубую оценку, токенизатор и факт вызова ответа', async () => {
    const log = captureLog();

    await chatIn(scriptedAi({ replies: [usageAnswer(360)] }), [QUESTION]);

    const completed = log.completed().at(-1);
    expect(completed.replyInputTokens).toBe(360);
    expect(completed.promptTokens).toBeGreaterThan(0);
    expect(completed.roughTokens).toBeGreaterThan(completed.promptTokens);
  });

  // Сжатие идёт после ответа: его токенов в записи ответа нет (FR-127, изменено с разрешения инженера 2026-12-25).
  it('AC-83 вызов фолда и повтор ответа не попадают в факт вызова ответа', async () => {
    const saved = await saveSettings({
      values: { windowMaxTokens: 500, windowAfterFoldTokens: 0 },
    });
    expect(saved.status).toBe(200);
    const notBySchema = { response: { text: 'no reply field' }, usage: { prompt_tokens: 777 } };
    const ai = scriptedAi({
      replies: [usageAnswer(40), usageAnswer(40), notBySchema, usageAnswer(400)],
      summaries: [{ ...modelSummary('The visitor sent emoji.'), usage: { prompt_tokens: 900 } }],
    });
    const log = captureLog();

    await chatIn(ai, [emojiTokens(300), emojiTokens(300), 'And now?']);

    const completed = log.completed().at(-1);
    expect(completed.memoryStep).toBe('fold');
    expect(completed.attempts).toBe(2);
    expect(completed.replyInputTokens).toBe(400);
    expect(completed.inputTokens).toBe(777 + 400);
  });
});

describe('US-19. Коэффициенты в админке', () => {
  it('AC-84 коэффициенты — отношения сумм, порог 3 %', async () => {
    const stub = env.SETTINGS.get(env.SETTINGS.idFromName('global'));
    await stub.recordTokenSample({ rough: 1000, tokenizer: 300, actual: 300 });
    await stub.recordTokenSample({ rough: 1200, tokenizer: 400, actual: 412 });

    const result = await accuracy();

    expect(result).toMatchObject({
      samples: 2,
      tokenizerRatio: Math.round((712 / 700) * 1000) / 1000,
      roughRatio: Math.round((712 / 2200) * 1000) / 1000,
      minRatio: 1,
      maxRatio: 1.03,
      driftWarningPercent: 3,
      withinThreshold: 2,
    });
    expect(result.updatedAt).not.toBeNull();
  });

  it('AC-85 хранятся последние 100 образцов', async () => {
    const stub = env.SETTINGS.get(env.SETTINGS.idFromName('global'));
    await stub.recordTokenSample({ rough: 900, tokenizer: 300, actual: 600 });
    for (let index = 0; index < 100; index += 1) {
      await stub.recordTokenSample({ rough: 900, tokenizer: 300, actual: 300 });
    }

    const result = await accuracy();

    expect(result.samples).toBe(100);
    expect(result.maxRatio).toBe(1);
    expect(result.withinThreshold).toBe(100);
  });

  it('AC-92 образцов нет: число 0 и пустые значения', async () => {
    const response = await readAccuracy();

    expect(response.status).toBe(200);
    expect(tokenAccuracySchema.parse(await response.json())).toEqual({
      samples: 0,
      tokenizerRatio: null,
      roughRatio: null,
      minRatio: null,
      maxRatio: null,
      driftWarningPercent: 3,
      withinThreshold: 0,
      updatedAt: null,
    });
  });
});

describe('US-18. Ответ без usage', () => {
  it('AC-87 модель не вернула usage: ответ обычный, образца нет', async () => {
    const log = captureLog();

    const response = await send(scriptedAi({ replies: [{ response: { reply: 'ok' } }] }), {
      text: QUESTION,
    });

    expect(response.status).toBe(200);
    expect(log.completed().at(-1).replyInputTokens).toBeUndefined();
    expect((await accuracy()).samples).toBe(0);
  });
});

describe('US-20. Предупреждение о расхождении', () => {
  it('AC-88 расхождение больше порога даёт tokens.accuracy_drift', async () => {
    const tokens = await promptTokensOfQuestion();
    const actual = Math.ceil(tokens * 1.05);
    const log = captureLog();

    await chatIn(scriptedAi({ replies: [usageAnswer(actual)] }), [QUESTION]);

    const [drift] = log.events('tokens.accuracy_drift');
    expect(drift).toMatchObject({
      level: 'warn',
      promptTokens: tokens,
      replyInputTokens: actual,
      driftWarningPercent: 3,
    });
  });

  it('AC-89 расхождение в пределах порога предупреждения не даёт', async () => {
    const tokens = await promptTokensOfQuestion();
    const log = captureLog();

    await chatIn(scriptedAi({ replies: [usageAnswer(Math.floor(tokens * 1.03))] }), [QUESTION]);

    expect(log.events('tokens.accuracy_drift')).toEqual([]);
    expect((await accuracy()).samples).toBe(1);
  });

  it('AC-90 сбой записи образца не мешает ответу', async () => {
    const log = captureLog();
    const brokenSettings = {
      idFromName: (name) => env.SETTINGS.idFromName(name),
      get(id) {
        const stub = env.SETTINGS.get(id);
        return {
          getEffective: () => stub.getEffective(),
          recordTokenSample: async () => {
            throw new Error('settings storage is unavailable');
          },
        };
      },
    };

    const response = await send(
      scriptedAi({ replies: [usageAnswer(360)] }),
      { text: QUESTION },
      { ...env, SETTINGS: brokenSettings },
    );

    expect(response.status).toBe(200);
    expect(log.events('tokens.accuracy_record_failed')).toEqual([
      expect.objectContaining({ level: 'warn' }),
    ]);
  });

  it('AC-94 порог из админки: 5 % при пороге 10 % — без предупреждения', async () => {
    const tokens = await promptTokensOfQuestion();
    expect((await saveSettings({ values: { driftWarningPercent: 10 } })).status).toBe(200);
    const log = captureLog();

    await chatIn(scriptedAi({ replies: [usageAnswer(Math.ceil(tokens * 1.05))] }), [QUESTION]);

    expect(log.events('tokens.accuracy_drift')).toEqual([]);
    expect(await accuracy()).toMatchObject({
      samples: 1,
      driftWarningPercent: 10,
      withinThreshold: 1,
    });
  });

  it('AC-95 порог 0 или 25 отклоняется', async () => {
    for (const driftWarningPercent of [0, 25]) {
      const response = await saveSettings({ values: { driftWarningPercent } });

      const problem = await expectProblem(response, 400, 'VALIDATION_ERROR');
      expect(problem.field).toBe('values.driftWarningPercent');
    }
    expect((await accuracy()).driftWarningPercent).toBe(3);
  });
});

describe('US-18. Модель без изменений', () => {
  it('AC-82 обычный ответ посетителю не меняется', async () => {
    const response = await send(scriptedAi({ replies: [modelAnswer('Hi there!')] }), {
      text: QUESTION,
    });

    expect(response.status).toBe(200);
    expect((await response.json()).reply).toBe('Hi there!');
  });
});
