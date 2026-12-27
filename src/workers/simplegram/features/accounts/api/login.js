// Вход через Google: начало и адрес возврата (FR-178, FR-179, AC-196…AC-200). Контракт:
// src/contracts/http/simplegram.openapi.yaml, операции startGoogleLogin и finishGoogleLogin.
// Неудача возвращает на страницу входа с причиной в адресе; текст сообщения берёт страница.

import { logEvent } from '../../../../../platform/logger.js';
import { accountsStub } from '../adapters/accounts-store.js';
import {
  GoogleUnavailableError,
  LoginRejectedError,
  fetchProfile,
  isLoginConfigured,
  loginUrl,
} from '../adapters/google-oidc.js';
import { randomSecret, sha256 } from '../adapters/secrets.js';
import { setLogin, setSession, takeLogin } from './session-cookie.js';

const redirectUri = (c) => `${new URL(c.req.url).origin}/auth/google/callback`;

// result — cancelled, failed или unavailable; reason — подробность только для журнала (FR-191).
export function loginFailed(c, result, reason) {
  logEvent('warn', 'auth.login_failed', { requestId: c.get('requestId'), result, reason });
  return c.redirect(`/?login=${result}`);
}

export async function startGoogleLogin(c) {
  if (!isLoginConfigured(c.env)) return loginFailed(c, 'unavailable', 'not_configured');
  const login = { state: randomSecret(), nonce: randomSecret(), verifier: randomSecret() };
  setLogin(c, login);
  c.header('Cache-Control', 'no-store');
  return c.redirect(await loginUrl(c.env, { ...login, redirectUri: redirectUri(c) }));
}

async function signIn(c, login, code) {
  const { nonce, verifier } = login;
  const profile = await fetchProfile(c.env, {
    code,
    nonce,
    verifier,
    redirectUri: redirectUri(c),
  });
  const token = randomSecret();
  const accounts = accountsStub(c.env.ACCOUNTS);
  const { isNew } = await accounts.startSession(profile, await sha256(token));
  setSession(c, token);
  logEvent('info', 'auth.login', { requestId: c.get('requestId'), isNew });
}

export async function finishGoogleLogin(c) {
  c.header('Cache-Control', 'no-store');
  const { code, state, error: refusal } = c.req.query();
  const login = takeLogin(c);
  if (!login || login.state !== state) return loginFailed(c, 'failed', 'state');
  if (refusal === 'access_denied') return loginFailed(c, 'cancelled', refusal);
  if (!code) return loginFailed(c, 'failed', 'no_code');
  try {
    await signIn(c, login, code);
  } catch (error) {
    if (error instanceof LoginRejectedError) return loginFailed(c, 'failed', error.reason);
    const reason =
      error instanceof GoogleUnavailableError ? `google ${error.message}` : error?.name;
    return loginFailed(c, 'unavailable', reason);
  }
  return c.redirect('/');
}
