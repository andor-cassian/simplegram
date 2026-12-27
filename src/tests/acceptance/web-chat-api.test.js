// Приёмочные тесты API веб-чата, этап 2. Спецификация: docs/specs/web-chat.md.
// Изменять только по явному запросу инженера (DEV-03).
// Изменения этапа 3 (AC-01, AC-18, AC-19 — в ответе появился conversationId; AC-20 перенесён в
// AC-21 с обратным смыслом) разрешены инженером 2026-12-10.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { sendMessageResponseSchema } from '../../contracts/generated/simplegram.js';
import { waitForWholeWindow } from '../support/session.js';
import {
  MODEL_TIMEOUT_MS,
  nextIp,
  modelAnswer,
  fakeAi,
  post,
  expectProblem,
} from './support/api.js';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('US-04. Ответ модели через API', () => {
  it('AC-01 API возвращает ответ модели и идентификатор разговора по контракту', async () => {
    const ai = fakeAi(modelAnswer('Hi! How can I help?'));
    const response = await post(ai, 'Hello');

    expect(response.status).toBe(200);
    const body = sendMessageResponseSchema.parse(await response.json());
    expect(body.reply).toBe('Hi! How can I help?');
    expect(body.conversationId).toMatch(/^[0-9a-f]{64}$/);
  });

  it('AC-01 API принимает ответ модели, пришедший JSON-строкой', async () => {
    const ai = fakeAi({ response: '{"reply":"Hello there"}' });
    const response = await post(ai, 'Hello');

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ reply: 'Hello there' });
  });

  it('AC-16 одиннадцатое сообщение за минуту от одного пользователя получает 429 без вызова модели', async () => {
    const ai = fakeAi(modelAnswer('ok'));
    const ip = nextIp();
    await waitForWholeWindow(3000);
    for (let sent = 0; sent < 10; sent += 1) {
      expect((await post(ai, `message ${sent}`, ip)).status).toBe(200);
    }

    const response = await post(ai, 'one more', ip);

    await expectProblem(response, 429, 'RATE_LIMITED');
    expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(ai.run).toHaveBeenCalledTimes(10);
  });

  it('AC-16 лимит одного счётчика не задевает другой', async () => {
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

  it('AC-17 модель не ответила за 30 секунд — 503', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const ai = { run: vi.fn(() => new Promise(() => {})) };

    const pending = post(ai, 'Hello');
    // С этапа 3 сообщение сначала идёт в Durable Object разговора: время сдвигается,
    // когда вызов модели уже начался и таймер ожидания запущен.
    await vi.waitFor(() => expect(ai.run).toHaveBeenCalled());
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
    expect(await response.json()).toMatchObject({ reply: 'Second try' });
    expect(ai.run).toHaveBeenCalledTimes(2);
  });

  it('AC-19 HTML в ответе модели возвращается как текст без изменений', async () => {
    const htmlReply = '<img src=x onerror=alert(1)> done';
    const response = await post(fakeAi(modelAnswer(htmlReply)), 'Hello');

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toMatch(/^application\/json/);
    expect(await response.json()).toMatchObject({ reply: htmlReply });
  });
});
