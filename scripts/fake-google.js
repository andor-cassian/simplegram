// Подставной Google для входа на своём компьютере: настоящие ключи Google хранятся только в секретах
// GitHub (SEC-01). Отвечает на те же три адреса, подписывает токены своим ключом и живёт на 127.0.0.1.
// Воркер принимает его только через переменную GOOGLE_LOCAL_URL (google-oidc.js).

import { createHash, createSign, generateKeyPairSync, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';

export const LOCAL_CLIENT_ID = 'local-client';
export const LOCAL_USERS = {
  ann: { sub: '2001', email: 'ann@example.com', name: 'Ann Example' },
  admin: { sub: '1000', email: 'admin@example.com', name: 'Local Admin' },
};
const KEY_ID = 'local-key';

const escapeHtml = (text) => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);
const base64Url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

// Ссылка возврата на сайт с параметрами ответа Google.
function returnUrl(query, params) {
  const url = new URL(query.get('redirect_uri'));
  url.search = new URLSearchParams({ ...params, state: query.get('state') });
  return url.toString();
}

function accountPage(query, codeFor) {
  const link = (href, text) => `<p><a href="${escapeHtml(href)}">${escapeHtml(text)}</a></p>`;
  const accounts = Object.entries(LOCAL_USERS).map(([id, { name, email }]) =>
    link(returnUrl(query, { code: codeFor(id) }), `${name} (${email})`),
  );
  const cancel = link(returnUrl(query, { error: 'access_denied' }), 'Cancel');
  return `<!doctype html><html lang="en"><title>Local sign-in</title>
<h1>Local sign-in, not Google</h1>${accounts.join('')}${cancel}</html>`;
}

function signToken(claims, privateKey) {
  const body = `${base64Url({ alg: 'RS256', kid: KEY_ID })}.${base64Url(claims)}`;
  return `${body}.${createSign('RSA-SHA256').update(body).sign(privateKey, 'base64url')}`;
}

async function readForm(request) {
  let body = '';
  for await (const chunk of request) body += chunk;
  return new URLSearchParams(body);
}

// Код входа: помнит, что прислал сайт, чтобы вернуть nonce и проверить PKCE.
function issueCode(codes, user, query) {
  const code = randomBytes(16).toString('hex');
  codes.set(code, { user, nonce: query.get('nonce'), challenge: query.get('code_challenge') });
  return code;
}

export function startFakeGoogle(port) {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  // Выданные коды: каждый действует один раз, как у Google.
  const codes = new Map();

  const answer = (response, status, type, body) => {
    response.writeHead(status, { 'Content-Type': type });
    response.end(body);
  };
  const json = (response, status, body) =>
    answer(response, status, 'application/json', JSON.stringify(body));

  const exchange = (form) => {
    const issued = codes.get(form.get('code'));
    codes.delete(form.get('code'));
    const challenge = createHash('sha256')
      .update(form.get('code_verifier') ?? '')
      .digest('base64url');
    if (issued?.challenge !== challenge) return null;
    const claims = {
      iss: 'https://accounts.google.com',
      aud: LOCAL_CLIENT_ID,
      exp: Math.floor(Date.now() / 1000) + 3600,
      nonce: issued.nonce,
      email_verified: true,
      ...LOCAL_USERS[issued.user],
    };
    return { id_token: signToken(claims, privateKey) };
  };

  const server = createServer(async (request, response) => {
    const { pathname, searchParams } = new URL(request.url, `http://127.0.0.1:${port}`);
    if (pathname === '/login') {
      const codeFor = (user) => issueCode(codes, user, searchParams);
      return answer(response, 200, 'text/html; charset=utf-8', accountPage(searchParams, codeFor));
    }
    if (pathname === '/keys') {
      const jwk = { ...publicKey.export({ format: 'jwk' }), kid: KEY_ID, alg: 'RS256' };
      return json(response, 200, { keys: [jwk] });
    }
    if (pathname === '/token') {
      const tokens = exchange(await readForm(request));
      return json(response, tokens ? 200 : 400, tokens ?? { error: 'invalid_grant' });
    }
    return answer(response, 404, 'text/plain', 'Not found');
  });
  server.listen(port, '127.0.0.1');
  return server;
}

// Параметры wrangler dev для локального входа. Это не секреты: подставной Google их не проверяет.
export const localLoginArgs = (googlePort) =>
  Object.entries({
    GOOGLE_LOCAL_URL: `http://127.0.0.1:${googlePort}`,
    GOOGLE_CLIENT_ID: LOCAL_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: 'local-only',
    ADMIN_EMAILS: LOCAL_USERS.admin.email,
  }).flatMap(([name, value]) => ['--var', `${name}:${value}`]);

const cookiesOf = (response) =>
  response.headers.getSetCookie().map((cookie) => cookie.split(';')[0]);

// Вход без браузера: для скриптов eval и тестов. Возвращает cookie сессии.
export async function signInLocally(base, user) {
  const manual = { redirect: 'manual' };
  const started = await fetch(`${base}/auth/google/login`, manual);
  const page = await (await fetch(started.headers.get('Location'))).text();
  const index = Object.keys(LOCAL_USERS).indexOf(user);
  const link = [...page.matchAll(/href="([^"]+)"/g)][index][1].replaceAll('&#38;', '&');
  const [login] = cookiesOf(started);
  const finished = await fetch(link, { ...manual, headers: { Cookie: login } });
  const session = cookiesOf(finished).find((cookie) => cookie.startsWith('__Host-session='));
  if (!session) throw new Error(`Local sign-in failed: ${finished.headers.get('Location')}`);
  return session;
}
