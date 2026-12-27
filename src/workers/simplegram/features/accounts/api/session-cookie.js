// Cookie входа (FR-181). Приставка __Host- не даёт поддомену подменить cookie: браузер принимает её только
// с Secure, Path=/ и без Domain.

import { getCookie, setCookie } from 'hono/cookie';
import { SESSION_DAYS } from '../domain/account-rules.js';
import { isSecretFormat } from '../adapters/secrets.js';

const SESSION = '__Host-session';
const LOGIN = '__Host-login';
const LOGIN_SECONDS = 600;
// Lax, а не Strict: иначе cookie не придёт при возврате со страницы Google.
const ATTRIBUTES = { path: '/', secure: true, httpOnly: true, sameSite: 'Lax' };

const clear = (c, name) => setCookie(c, name, '', { ...ATTRIBUTES, maxAge: 0 });

export const setSession = (c, token) =>
  setCookie(c, SESSION, token, { ...ATTRIBUTES, maxAge: SESSION_DAYS * 24 * 60 * 60 });
export const clearSession = (c) => clear(c, SESSION);

// Значение не нашего формата до хранилища не доходит.
export function readSession(c) {
  const token = getCookie(c, SESSION);
  return isSecretFormat(token) ? token : null;
}

// Начатый вход: state, nonce и проверочный код PKCE живут в браузере, а не на сервере.
export const setLogin = (c, { state, nonce, verifier }) =>
  setCookie(c, LOGIN, [state, nonce, verifier].join('.'), {
    ...ATTRIBUTES,
    maxAge: LOGIN_SECONDS,
  });

// Читается один раз: повторный ответ с тем же state уже не подойдёт (AC-198).
export function takeLogin(c) {
  const parts = (getCookie(c, LOGIN) ?? '').split('.');
  clear(c, LOGIN);
  if (parts.length !== 3 || !parts.every(isSecretFormat)) return null;
  const [state, nonce, verifier] = parts;
  return { state, nonce, verifier };
}
