// Приёмочные тесты API веб-чата, этап 2. Спецификация: docs/specs/web-chat.md.
// Изменять только по явному запросу инженера (DEV-03).
//
// Workers AI подменяется заглушкой (TEST-05). Ограничение частоты — настоящая привязка
// MESSAGE_RATE_LIMITER из локального окружения Cloudflare.

import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../workers/simplegram/index.js';
import { problemSchema, sendMessageResponseSchema } from '../../contracts/generated/simplegram.js';

const URL = 'http://localhost/api/v1/messages';
const MODEL_ID = '@cf/meta/llama-4-scout-17b-16e-instruct';
const MODEL_TIMEOUT_MS = 20_000;

let ipCounter = 0;
// У каждого теста свой IP-адрес, чтобы счётчики ограничения частоты не пересекались.
const nextIp = () => `203.0.113.${(ipCounter += 1)}`;

const modelAnswer = (reply) => ({
  response: { reply },
  usage: { prompt_tokens: 40, completion_tokens: 8 },
});

function fakeAi(...answers) {
  const queue = [...answers];
  return { run: vi.fn(async () => (queue.length > 1 ? queue.shift() : queue[0])) };
}

function post(ai, text, ip = nextIp()) {
  return app.request(
    URL,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      body: JSON.stringify({ text }),
    },
    { ...env, AI: ai },
  );
}

async function expectProblem(response, status, code) {
  expect(response.status).toBe(status);
  expect(response.headers.get('Content-Type')).toBe('application/problem+json');
  const problem = problemSchema.parse(await response.json());
  expect(problem.code).toBe(code);
  return problem;
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('US-04. Ответ модели через API', () => {
  it('AC-01 API возвращает ответ модели по контракту', async () => {
    const ai = fakeAi(modelAnswer('Hi! How can I help?'));
    const response = await post(ai, 'Hello');

    expect(response.status).toBe(200);
    expect(sendMessageResponseSchema.parse(await response.json())).toEqual({
      reply: 'Hi! How can I help?',
    });
  });

  it('AC-01 API принимает ответ модели, пришедший JSON-строкой', async () => {
    const ai = fakeAi({ response: '{"reply":"Hello there"}' });
    const response = await post(ai, 'Hello');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ reply: 'Hello there' });
  });

  it('AC-16 одиннадцатое сообщение за минуту с одного IP получает 429 без вызова модели', async () => {
    const ai = fakeAi(modelAnswer('ok'));
    const ip = nextIp();
    for (let sent = 0; sent < 10; sent += 1) {
      expect((await post(ai, `message ${sent}`, ip)).status).toBe(200);
    }

    const response = await post(ai, 'one more', ip);

    await expectProblem(response, 429, 'RATE_LIMITED');
    expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(ai.run).toHaveBeenCalledTimes(10);
  });

  it('AC-16 лимит одного IP не задевает другой IP', async () => {
    const ai = fakeAi(modelAnswer('ok'));
    const busyIp = nextIp();
    for (let sent = 0; sent < 11; sent += 1) await post(ai, 'spam', busyIp);

    expect((await post(ai, 'Hello', nextIp())).status).toBe(200);
  });

  it('AC-17 ошибка Workers AI даёт 503 без текста ошибки модели', async () => {
    const ai = {
      run: vi.fn().mockRejectedValue(new Error('3036: daily free allocation exceeded')),
    };
    const response = await post(ai, 'Hello');

    const problem = await expectProblem(response, 503, 'MODEL_UNAVAILABLE');
    expect(JSON.stringify(problem)).not.toContain('3036');
    expect(JSON.stringify(problem)).not.toContain('allocation');
  });

  it('AC-17 модель не ответила за 20 секунд — 503', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const ai = { run: vi.fn(() => new Promise(() => {})) };

    const pending = post(ai, 'Hello');
    await vi.advanceTimersByTimeAsync(MODEL_TIMEOUT_MS);

    await expectProblem(await pending, 503, 'MODEL_UNAVAILABLE');
  });

  it('AC-18 два ответа не по схеме подряд — 502 и ровно два вызова модели', async () => {
    const ai = fakeAi({ response: 'Sure! Here is my answer' }, modelAnswer('   '));
    const response = await post(ai, 'Hello');

    await expectProblem(response, 502, 'MODEL_BAD_OUTPUT');
    expect(ai.run).toHaveBeenCalledTimes(2);
  });

  it('AC-18 повтор после одного ответа не по схеме даёт ответ', async () => {
    const ai = fakeAi({ response: { answer: 'wrong field' } }, modelAnswer('Second try'));
    const response = await post(ai, 'Hello');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ reply: 'Second try' });
    expect(ai.run).toHaveBeenCalledTimes(2);
  });

  it('AC-19 HTML в ответе модели возвращается как текст без изменений', async () => {
    const htmlReply = '<img src=x onerror=alert(1)> done';
    const response = await post(fakeAi(modelAnswer(htmlReply)), 'Hello');

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toMatch(/^application\/json/);
    expect(await response.json()).toEqual({ reply: htmlReply });
  });

  it('AC-20 модель получает только системный промпт и текущее сообщение', async () => {
    const ai = fakeAi(modelAnswer('ok'));
    const ip = nextIp();
    await post(ai, 'My name is Ann', ip);
    await post(ai, 'What is my name?', ip);

    const [model, input] = ai.run.mock.calls[1];
    expect(model).toBe(MODEL_ID);
    expect(input.messages).toHaveLength(2);
    expect(input.messages[0].role).toBe('system');
    expect(input.messages[0].content.length).toBeGreaterThan(0);
    expect(input.messages[1]).toEqual({ role: 'user', content: 'What is my name?' });
    expect(JSON.stringify(input)).not.toContain('Ann');
    expect(input.max_tokens).toBe(400);
    expect(input.response_format.type).toBe('json_schema');
  });
});
