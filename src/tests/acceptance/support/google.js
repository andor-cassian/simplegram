// Подставной Google для тестов API (TEST-05): ключ настоящий, подпись проверяется. Не тесты.

import { env } from 'cloudflare:workers';
import { vi } from 'vitest';
import { app } from '../../../workers/simplegram/index.js';

export const ORIGIN = 'http://localhost';
export const TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const KEYS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const KEY_ID = 'test-key';
const RSA = {
  name: 'RSASSA-PKCS1-v1_5',
  hash: 'SHA-256',
  modulusLength: 2048,
  publicExponent: new Uint8Array([1, 0, 1]),
};

const base64Url = (data) =>
  btoa(typeof data === 'string' ? data : String.fromCharCode(...new Uint8Array(data)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');
const toPart = (value) => base64Url(String.fromCharCode(...new TextEncoder().encode(value)));

const generateKey = () => crypto.subtle.generateKey(RSA, true, ['sign', 'verify']);

export const claimsFor = (nonce, changes = {}) => ({
  iss: 'https://accounts.google.com',
  aud: 'test-client',
  exp: Math.floor(Date.now() / 1000) + 3600,
  nonce,
  sub: '3001',
  email: 'ann@example.com',
  email_verified: true,
  name: 'Ann Example',
  picture: 'https://example.com/ann.png',
  ...changes,
});

async function signToken(claims, { privateKey }) {
  const body = `${toPart(JSON.stringify({ alg: 'RS256', kid: KEY_ID }))}.${toPart(JSON.stringify(claims))}`;
  const signature = await crypto.subtle.sign(RSA, privateKey, new TextEncoder().encode(body));
  return `${body}.${base64Url(signature)}`;
}

// answer — ответ обмена кода вместо токена; claims — изменения в токене; isForged — подпись чужим ключом.
export async function stubGoogle(login, { claims, isForged = false, answer } = {}) {
  const key = await generateKey();
  const token = await signToken(
    claimsFor(login.google.searchParams.get('nonce'), claims),
    isForged ? await generateKey() : key,
  );
  const jwk = { ...(await crypto.subtle.exportKey('jwk', key.publicKey)), kid: KEY_ID };
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
    if (String(url) === KEYS_URL) return Response.json({ keys: [jwk] });
    return answer ? answer() : Response.json({ id_token: token, access_token: 'google-access' });
  });
}

const cookieFrom = (response, name) =>
  response.headers.getSetCookie().find((cookie) => cookie.startsWith(`${name}=`));

// Нажатие Sign in with Google: адрес страницы Google и cookie начатого входа.
export async function startLogin() {
  const response = await app.request(`${ORIGIN}/auth/google/login`, {}, env);
  return {
    response,
    google: new URL(response.headers.get('Location')),
    cookie: cookieFrom(response, '__Host-login').split(';')[0],
  };
}

export const returnFromGoogle = (login, params = {}) => {
  const query = new URLSearchParams({
    code: 'one-time-code',
    state: login.google.searchParams.get('state'),
    ...params,
  });
  const url = `${ORIGIN}/auth/google/callback?${query}`;
  return app.request(url, { headers: login.cookie ? { Cookie: login.cookie } : {} }, env);
};

export const sessionCookie = (response) => cookieFrom(response, '__Host-session');
