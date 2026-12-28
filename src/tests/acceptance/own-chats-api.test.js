// Приёмочные тесты прав и лимитов. Спецификация: docs/specs/google-login.md, US-43…US-46.
// Изменять только по явному запросу инженера (DEV-03). Добавлены с разрешения инженера 2026-12-27.

import { env } from 'cloudflare:workers';
import { reset } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../workers/simplegram/index.js';
import { ADMIN, ANN, BOB, requestWith, signIn, waitForWholeWindow } from '../support/session.js';
import { API, DAY_MS, expectProblem, modelAnswer, scriptedAi } from './support/api.js';
import { ADMIN_SETTINGS } from './support/admin.js';

const freeLimiter = { limit: async () => ({ success: true }) };
const bindingsWith = (ai) => ({ ...env, AI: ai, MESSAGE_RATE_LIMITER: freeLimiter });
const jsonPost = (body, headers = {}) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
});

const send = (cookie, body, { ai = scriptedAi(), headers } = {}) =>
  requestWith(cookie, `${API}/messages`, jsonPost(body, headers), { bindings: bindingsWith(ai) });
const sendByKey = (key, body, ai = scriptedAi()) =>
  app.request(
    `${API}/messages`,
    jsonPost(body, { Authorization: `Bearer ${key}` }),
    bindingsWith(ai),
  );
const me = async (cookie) => (await requestWith(cookie, `${API}/me`)).json();
const history = (cookie, id) => requestWith(cookie, `${API}/conversations/${id}/messages`);
const startChat = async (cookie, text) =>
  (await (await send(cookie, { text })).json()).conversationId;

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await reset();
});

describe('US-43, US-44. Свои чаты', () => {
  it('AC-203 на другом устройстве — чат с самым поздним сообщением', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const laptop = await signIn(ANN);
    const first = await startChat(laptop, 'First chat');
    vi.setSystemTime(Date.now() + 1000);
    const second = await startChat(laptop, 'Second chat');

    const phone = await signIn(ANN);
    expect((await me(phone)).conversationId).toBe(second);
    const { messages } = await (await history(phone, second)).json();
    expect(messages.map(({ text }) => text)).toEqual(['Second chat']);

    vi.setSystemTime(Date.now() + 1000);
    await send(laptop, { text: 'More', conversationId: first });
    expect((await me(phone)).conversationId).toBe(first);
  });

  it('AC-204 первый вход и неудачное первое сообщение: чата ещё нет', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const cookie = await signIn(ANN);
    expect((await me(cookie)).conversationId).toBeNull();

    const failing = { run: vi.fn().mockRejectedValue(new Error('down')) };
    await expectProblem(
      await send(cookie, { text: 'Hello' }, { ai: failing }),
      503,
      'MODEL_UNAVAILABLE',
    );
    expect((await me(cookie)).conversationId).toBeNull();
  });

  it('AC-205 чужой чат: чтение, отправка и удаление — 404, чат не меняется', async () => {
    const [ann, bob, admin] = [await signIn(ANN), await signIn(BOB), await signIn(ADMIN)];
    const id = await startChat(ann, 'My secret');
    const ai = scriptedAi();

    for (const stranger of [bob, admin]) {
      const attempts = [
        await history(stranger, id),
        await send(stranger, { text: 'Hi', conversationId: id }, { ai }),
        await requestWith(stranger, `${API}/conversations/${id}`, { method: 'DELETE' }),
      ];
      for (const response of attempts) {
        await expectProblem(response, 404, 'CONVERSATION_NOT_FOUND');
      }
    }
    expect(ai.run).not.toHaveBeenCalled();
    expect((await (await history(ann, id)).json()).messages).toHaveLength(1);
  });

  it('AC-206 новый чат не удаляет прежний', async () => {
    const cookie = await signIn(ANN);
    const first = await startChat(cookie, 'First chat');
    await startChat(cookie, 'Second chat');

    expect((await history(cookie, first)).status).toBe(200);
  });
});

describe('US-45. Права админа', () => {
  const save = { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{}' };
  const adminCalls = [
    [ADMIN_SETTINGS, {}],
    [ADMIN_SETTINGS, save],
    [`${API}/admin/token-accuracy`, {}],
    [`${API}/admin/unknown`, {}],
  ];

  it('AC-208 пользователю админка отвечает 403', async () => {
    const cookie = await signIn(ANN);
    for (const [url, init] of adminCalls) {
      await expectProblem(await requestWith(cookie, url, init), 403, 'FORBIDDEN');
    }
  });

  it('AC-209 без сессии API отвечает 401, кроме открытых настроек', async () => {
    const calls = [
      ...adminCalls,
      [`${API}/me`, {}],
      [`${API}/messages`, jsonPost({ text: 'Hi' })],
      [`${API}/conversations/${'a'.repeat(64)}/messages`, {}],
      [`${API}/conversations/${'a'.repeat(64)}`, { method: 'DELETE' }],
      [`${API}/auth/logout`, { method: 'POST' }],
      [`${API}/settings`, { method: 'PUT' }],
    ];
    for (const [url, init] of calls) {
      await expectProblem(await app.request(url, init, env), 401, 'UNAUTHENTICATED');
      const forged = await requestWith(`__Host-session=${'x'.repeat(43)}`, url, init);
      await expectProblem(forged, 401, 'UNAUTHENTICATED');
    }
    expect((await app.request(`${API}/settings`, {}, env)).status).toBe(200);
  });

  it('AC-210 почту убрали из ADMIN_EMAILS — прежняя сессия теряет права', async () => {
    const cookie = await signIn(ADMIN);
    expect((await requestWith(cookie, ADMIN_SETTINGS)).status).toBe(200);
    expect((await me(cookie)).role).toBe('admin');

    for (const ADMIN_EMAILS of ['boss@example.com', '', undefined]) {
      const bindings = { ...env, ADMIN_EMAILS };
      const response = await requestWith(cookie, ADMIN_SETTINGS, {}, { bindings });
      await expectProblem(response, 403, 'FORBIDDEN');
    }
  });
});

describe('US-46. Лимиты и служебный ключ', () => {
  const sendMany = async (cookie, count) => {
    const id = await startChat(cookie, 'message 1');
    for (let sent = 2; sent <= count; sent += 1) {
      const response = await send(cookie, { text: `message ${sent}`, conversationId: id });
      expect(response.status).toBe(200);
    }
    return id;
  };

  it('AC-211 тридцать первое сообщение за сутки: 429 и время сброса, модель не вызывается', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-10T22:30:00Z'));
    const cookie = await signIn(ANN);
    const id = await sendMany(cookie, 30);
    const ai = scriptedAi();

    const response = await send(cookie, { text: 'one more', conversationId: id }, { ai });

    const problem = await expectProblem(response, 429, 'DAILY_LIMIT_REACHED');
    expect(problem.resetAt).toBe('2027-01-11T00:00:00.000Z');
    expect(response.headers.get('Retry-After')).toBe('5400');
    expect(ai.run).not.toHaveBeenCalled();
    expect((await send(await signIn(BOB), { text: 'Hi' })).status).toBe(200);

    vi.setSystemTime(new Date('2027-01-11T00:00:01Z'));
    expect((await send(cookie, { text: 'new day', conversationId: id })).status).toBe(200);
  }, 20_000);

  it('AC-211 сбои и повторы не считаются, сохранённый ответ доступен после лимита', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const cookie = await signIn(ANN);
    const id = await sendMany(cookie, 29);
    const failing = { run: vi.fn().mockRejectedValue(new Error('down')) };
    await send(cookie, { text: 'fails', conversationId: id }, { ai: failing });
    const last = { text: 'last', conversationId: id };
    const headers = { 'Idempotency-Key': crypto.randomUUID() };
    const ai = scriptedAi({ replies: [modelAnswer('Saved answer')] });
    expect((await send(cookie, last, { ai, headers })).status).toBe(200);

    const repeated = await send(cookie, last, { headers });

    expect(await repeated.json()).toMatchObject({ reply: 'Saved answer', conversationId: id });
    const next = await send(cookie, { text: 'one more', conversationId: id });
    await expectProblem(next, 429, 'DAILY_LIMIT_REACHED');
  }, 20_000);

  it('AC-211 одновременные сообщения не обходят лимит', async () => {
    const cookie = await signIn(ANN);
    await sendMany(cookie, 28);

    const responses = await Promise.all(
      Array.from({ length: 5 }, (_, index) => send(cookie, { text: `parallel ${index}` })),
    );

    const statuses = responses.map(({ status }) => status).sort();
    expect(statuses).toEqual([200, 200, 429, 429, 429]);
  }, 20_000);

  it('AC-211 на админа лимит не действует', async () => {
    await sendMany(await signIn(ADMIN), 31);
  }, 20_000);

  it('AC-212 служебный ключ: ответ есть, админка 403, чужой чат 404', async () => {
    const auth = { headers: { Authorization: 'Bearer test-check-key' } };
    const response = await sendByKey('test-check-key', { text: 'Hello' });
    expect(response.status).toBe(200);
    const { conversationId } = await response.json();
    const annsChat = await startChat(await signIn(ANN), 'Private');

    for (const path of ['/admin/settings', '/me', `/conversations/${conversationId}/messages`]) {
      await expectProblem(await app.request(`${API}${path}`, auth, env), 403, 'FORBIDDEN');
    }
    const foreign = await sendByKey('test-check-key', { text: 'Hi', conversationId: annsChat });
    await expectProblem(foreign, 404, 'CONVERSATION_NOT_FOUND');
    const drop = (id) =>
      app.request(`${API}/conversations/${id}`, { ...auth, method: 'DELETE' }, env);
    await expectProblem(await drop(annsChat), 404, 'CONVERSATION_NOT_FOUND');
    expect((await drop(conversationId)).status).toBe(204);
  });

  it('AC-212 неверный или незаданный ключ — 401', async () => {
    const ai = scriptedAi();
    await expectProblem(await sendByKey('wrong', { text: 'Hi' }, ai), 401, 'UNAUTHENTICATED');
    const request = jsonPost({ text: 'Hi' }, { Authorization: 'Bearer ' });
    for (const CHECK_TOKEN of ['', undefined]) {
      const response = await app.request(`${API}/messages`, request, {
        ...bindingsWith(ai),
        CHECK_TOKEN,
      });
      await expectProblem(response, 401, 'UNAUTHENTICATED');
    }
    expect(ai.run).not.toHaveBeenCalled();
  });

  it('AC-213 изменяющий запрос с чужого сайта — 403, данные не меняются', async () => {
    const cookie = await signIn(ANN);
    const id = await startChat(cookie, 'Hello');
    const url = `${API}/conversations/${id}`;
    for (const Origin of ['https://evil.example.com', 'null']) {
      const response = await requestWith(cookie, url, { method: 'DELETE', headers: { Origin } });
      await expectProblem(response, 403, 'FORBIDDEN');
    }
    expect((await history(cookie, id)).status).toBe(200);

    const own = { method: 'DELETE', headers: { Origin: 'http://localhost' } };
    expect((await requestWith(cookie, url, own)).status).toBe(204);
  });

  // До 3 с тест ждёт начала минуты, поэтому предел 15 с (разрешение инженера 2026-12-28).
  // Сообщения идут в один чат: открытых чатов не больше трёх (FR-268, разрешение инженера 2026-12-28).
  it('FR-189 лимит в минуту считается на пользователя, а не на IP-адрес', async () => {
    const [ann, bob] = [await signIn(ANN), await signIn(BOB)];
    const bindings = { ...env, AI: scriptedAi() };
    const from = (cookie, ip, conversationId) => {
      const body = { text: 'Hi', conversationId };
      const request = jsonPost(body, { 'CF-Connecting-IP': ip });
      return requestWith(cookie, `${API}/messages`, request, { bindings });
    };
    await waitForWholeWindow(3000);
    let conversationId;
    for (let sent = 1; sent <= 10; sent += 1) {
      const response = await from(ann, `192.0.2.${sent}`, conversationId);
      expect(response.status).toBe(200);
      ({ conversationId } = await response.json());
    }
    await expectProblem(await from(ann, '192.0.2.99', conversationId), 429, 'RATE_LIMITED');
    expect((await from(bob, '192.0.2.1')).status).toBe(200);
  }, 15_000);

  it('FR-193 анонимный чат без владельца открыть нельзя', async () => {
    const id = env.CONVERSATIONS.newUniqueId().toString();
    await expectProblem(await history(await signIn(ANN), id), 404, 'CONVERSATION_NOT_FOUND');
  });

  it('NFR-04 просроченные сессии и счётчики удаляются при следующем входе', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const old = await signIn(ANN);
    vi.setSystemTime(Date.now() + 8 * DAY_MS);
    await signIn(BOB);
    await expectProblem(await requestWith(old, `${API}/me`), 401, 'UNAUTHENTICATED');
  });
});
