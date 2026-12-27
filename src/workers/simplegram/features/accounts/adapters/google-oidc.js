// Вход через Google: OpenID Connect, обмен кода на сервере (FR-178, ADR-0016).

import { readProfile } from '../domain/id-token-claims.js';
import { fromBase64Url, sha256 } from './secrets.js';

const GOOGLE = Object.freeze({
  login: 'https://accounts.google.com/o/oauth2/v2/auth',
  token: 'https://oauth2.googleapis.com/token',
  keys: 'https://www.googleapis.com/oauth2/v3/certs',
});
const TIMEOUT_MS = 10_000;
const SIGNATURE = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
const LOCAL_BASE = /^http:\/\/(127\.0\.0\.1|localhost):\d+$/;

// Подставной Google (scripts/fake-google.js) принимается только с этого же компьютера: на сайте такой
// адрес недостижим, поэтому ошибка в настройках не отдаст вход чужому серверу (TM-044).
function endpoints({ GOOGLE_LOCAL_URL: base }) {
  if (!LOCAL_BASE.test(base ?? '')) return GOOGLE;
  return { login: `${base}/login`, token: `${base}/token`, keys: `${base}/keys` };
}

export const isLoginConfigured = (env) => Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

// Google не ответил или ответил ошибкой сервера: вход можно повторить (AC-200).
export class GoogleUnavailableError extends Error {
  name = 'GoogleUnavailableError';
}
// Ответ не прошёл проверку (AC-198, AC-199). reason — слово для журнала, без данных пользователя.
export class LoginRejectedError extends Error {
  name = 'LoginRejectedError';
  constructor(reason) {
    super(reason);
    this.reason = reason;
  }
}

export async function loginUrl(env, { redirectUri, state, nonce, verifier }) {
  const url = new URL(endpoints(env).login);
  url.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: await sha256(verifier),
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  return url.toString();
}

async function callGoogle(url, options, reason) {
  let response;
  try {
    response = await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.ok) return await response.json();
  } catch (error) {
    throw new GoogleUnavailableError(error?.name);
  }
  if (response.status >= 500 || response.status === 429) {
    throw new GoogleUnavailableError(`status ${response.status}`);
  }
  throw new LoginRejectedError(reason);
}

function parseToken(token) {
  try {
    const [header, payload, signature] = token.split('.');
    const json = (part) => JSON.parse(new TextDecoder().decode(fromBase64Url(part)));
    return {
      header: json(header),
      claims: json(payload),
      signed: new TextEncoder().encode(`${header}.${payload}`),
      signature: fromBase64Url(signature),
    };
  } catch {
    throw new LoginRejectedError('token_format');
  }
}

async function verifySignature({ header, signed, signature }, { keys }) {
  const jwk = keys?.find(({ kid }) => kid === header.kid);
  if (header.alg !== 'RS256' || !jwk) throw new LoginRejectedError('token_key');
  const key = await crypto.subtle.importKey('jwk', jwk, SIGNATURE, false, ['verify']);
  if (!(await crypto.subtle.verify(SIGNATURE, key, signature, signed))) {
    throw new LoginRejectedError('token_signature');
  }
}

// Код → профиль { sub, email, name }. Токены Google дальше этой функции не уходят (FR-178).
export async function fetchProfile(env, { code, redirectUri, nonce, verifier }) {
  const { token, keys } = endpoints(env);
  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    redirect_uri: redirectUri,
    code,
    code_verifier: verifier,
  });
  const answer = await callGoogle(token, { method: 'POST', body }, 'code');
  const parsed = parseToken(answer.id_token);
  await verifySignature(parsed, await callGoogle(keys, {}, 'token_key'));
  const { profile, reason } = readProfile(parsed.claims, {
    clientId: env.GOOGLE_CLIENT_ID,
    nonce,
    now: Date.now(),
  });
  if (reason) throw new LoginRejectedError(reason);
  return profile;
}
