// Приёмочные тесты входа через Google. Спецификация: docs/specs/google-login.md, US-42.
// Изменять только по явному запросу инженера (DEV-03). Добавлены с разрешения инженера 2026-12-27.

import { env } from 'cloudflare:workers';
import { reset, runInDurableObject } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { currentUserSchema } from '../../contracts/generated/simplegram.js';
import { ANN, requestWith, signIn } from '../support/session.js';
import { API, DAY_MS, expectProblem } from './support/api.js';
import {
  ORIGIN,
  TOKEN_URL,
  returnFromGoogle,
  sessionCookie,
  startLogin,
  stubGoogle,
} from './support/google.js';

let log;
beforeEach(() => {
  log = vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  await reset();
});

const me = (cookie) => requestWith(cookie, `${API}/me`);
const accountRows = (table) =>
  runInDurableObject(env.ACCOUNTS.get(env.ACCOUNTS.idFromName('global')), (_, state) =>
    state.storage.sql.exec(`SELECT * FROM ${table}`).toArray(),
  );

async function expectNoSession(response, reason) {
  expect(response.status).toBe(302);
  expect(response.headers.get('Location')).toBe(`/?login=${reason}`);
  expect(sessionCookie(response)).toBeUndefined();
  expect(await accountRows('sessions')).toEqual([]);
}

describe('US-42. Вход через Google', () => {
  it('AC-196 запрос к Google: state, nonce, PKCE S256 и только нужные данные', async () => {
    const { response, google, cookie } = await startLogin();

    expect(response.status).toBe(302);
    expect(google.origin + google.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    const params = Object.fromEntries(google.searchParams);
    expect(params).toMatchObject({
      client_id: 'test-client',
      redirect_uri: `${ORIGIN}/auth/google/callback`,
      response_type: 'code',
      scope: 'openid email profile',
      code_challenge_method: 'S256',
    });
    const [state, nonce, verifier] = cookie.split('=')[1].split('.');
    expect(params).toMatchObject({ state, nonce });
    expect(params.code_challenge).not.toBe(verifier);
    const [setCookie] = response.headers.getSetCookie();
    for (const part of ['Secure', 'HttpOnly', 'SameSite=Lax']) expect(setCookie).toContain(part);
  });

  it('AC-196 верный ответ Google создаёт сессию на 7 дней', async () => {
    const login = await startLogin();
    const fetch = await stubGoogle(login);

    const response = await returnFromGoogle(login);

    expect(response.headers.get('Location')).toBe('/');
    const cookie = sessionCookie(response);
    for (const part of ['Secure', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=604800']) {
      expect(cookie).toContain(part);
    }
    const [url, { body }] = fetch.mock.calls[0];
    expect(url).toBe(TOKEN_URL);
    expect(body.get('code_verifier')).toBe(login.cookie.split('.')[2]);
    const user = currentUserSchema.parse(await (await me(cookie.split(';')[0])).json());
    expect(user).toEqual({
      name: 'Ann Example',
      email: 'ann@example.com',
      role: 'user',
      conversationId: null,
    });
  });

  it('AC-196 хранятся только sub, почта, имя, время входа и случайный id, сессия — хешем', async () => {
    const login = await startLogin();
    await stubGoogle(login);
    const token = sessionCookie(await returnFromGoogle(login))
      .split(';')[0]
      .split('=')[1];

    const [user] = await accountRows('users');
    // id добавлен с разрешения инженера 2026-12-27 (docs/specs/user-chats.md, FR-206).
    expect(Object.keys(user).sort()).toEqual([
      'email',
      'first_login_at',
      'id',
      'last_login_at',
      'name',
      'sub',
    ]);
    const [session] = await accountRows('sessions');
    expect(JSON.stringify(session)).not.toContain(token);
  });

  it('AC-196 смена почты в Google не создаёт второго пользователя', async () => {
    for (const email of ['ann@example.com', 'ann.new@example.com']) {
      vi.restoreAllMocks();
      const login = await startLogin();
      await stubGoogle(login, { claims: { email } });
      await returnFromGoogle(login);
    }

    const users = await accountRows('users');
    expect(users).toHaveLength(1);
    expect(users[0].email).toBe('ann.new@example.com');
  });

  it('AC-197 отказ на странице Google', async () => {
    const login = await startLogin();
    const response = await returnFromGoogle(login, { code: '', error: 'access_denied' });
    await expectNoSession(response, 'cancelled');
  });

  it('AC-198 state не совпадает или вход начат в другом браузере', async () => {
    const login = await startLogin();
    const fetch = await stubGoogle(login);

    await expectNoSession(await returnFromGoogle(login, { state: 'other' }), 'failed');
    await expectNoSession(await returnFromGoogle({ ...login, cookie: null }), 'failed');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('AC-198 адрес возврата открыт второй раз: начатый вход уже забыт', async () => {
    const login = await startLogin();
    await stubGoogle(login);
    const response = await returnFromGoogle(login);

    const cleared = response.headers.getSetCookie().find((it) => it.startsWith('__Host-login='));
    expect(cleared).toContain('Max-Age=0');
    vi.restoreAllMocks();
    await stubGoogle(login, {
      answer: () => Response.json({ error: 'invalid_grant' }, { status: 400 }),
    });
    const repeated = await returnFromGoogle(login);
    expect(repeated.headers.get('Location')).toBe('/?login=failed');
    expect(sessionCookie(repeated)).toBeUndefined();
  });

  it.each([
    ['nonce', { nonce: 'other' }],
    ['aud', { aud: 'another-client' }],
    ['iss', { iss: 'https://evil.example.com' }],
    ['exp', { exp: Math.floor(Date.now() / 1000) - 3600 }],
    ['почта не подтверждена', { email_verified: false }],
    ['нет почты', { email: undefined }],
  ])('AC-198, AC-199 токен не принят: %s', async (_name, claims) => {
    const login = await startLogin();
    await stubGoogle(login, { claims });
    await expectNoSession(await returnFromGoogle(login), 'failed');
  });

  it('AC-199 токен подписан не ключом Google', async () => {
    const login = await startLogin();
    await stubGoogle(login, { isForged: true });
    await expectNoSession(await returnFromGoogle(login), 'failed');
  });

  it('AC-200 Google отвечает 503', async () => {
    const login = await startLogin();
    await stubGoogle(login, { answer: () => new Response('', { status: 503 }) });
    await expectNoSession(await returnFromGoogle(login), 'unavailable');
  });

  it('AC-200 Google не ответил за отведённое время', async () => {
    const login = await startLogin();
    await stubGoogle(login, {
      answer: () => Promise.reject(new DOMException('timed out', 'TimeoutError')),
    });
    await expectNoSession(await returnFromGoogle(login), 'unavailable');
  });

  it('AC-201 после выхода прежняя cookie не принимается', async () => {
    const cookie = await signIn(ANN);
    expect((await me(cookie)).status).toBe(200);

    const response = await requestWith(cookie, `${API}/auth/logout`, { method: 'POST' });

    expect(response.status).toBe(204);
    expect(sessionCookie(response)).toContain('Max-Age=0');
    await expectProblem(await me(cookie), 401, 'UNAUTHENTICATED');
  });

  it('AC-202 сессия истекает через 7 дней', async () => {
    const cookie = await signIn(ANN);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 7 * DAY_MS - 60_000);
    expect((await me(cookie)).status).toBe(200);

    vi.setSystemTime(Date.now() + 61_000);
    await expectProblem(await me(cookie), 401, 'UNAUTHENTICATED');
  });

  it('FR-191 в журнале нет почты, имени, sub и сессии', async () => {
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {});
    const login = await startLogin();
    await stubGoogle(login);
    const cookie = sessionCookie(await returnFromGoogle(login)).split(';')[0];
    await requestWith(cookie, `${API}/admin/settings`);
    await requestWith(cookie, `${API}/auth/logout`, { method: 'POST' });
    await me(cookie);

    const output = [...log.mock.calls, ...warn.mock.calls].flat().join('\n');
    for (const event of ['auth.login', 'auth.denied', 'auth.logout']) {
      expect(output).toContain(`"event":"${event}"`);
    }
    for (const secret of ['ann@', 'Ann Example', '3001', cookie.split('=')[1], 'one-time-code']) {
      expect(output).not.toContain(secret);
    }
  });
});
