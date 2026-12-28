// Вход в тестах API (не тесты): модульные и приёмочные тесты обращаются к воркеру от имени
// вошедшего пользователя. Страница Google здесь не участвует, её проверяет google-login-api.test.js.

import { env } from 'cloudflare:workers';
import { app } from '../../workers/simplegram/index.js';
import { accountsStub } from '../../workers/simplegram/features/accounts/adapters/accounts-store.js';
import {
  randomSecret,
  sha256,
} from '../../workers/simplegram/features/accounts/adapters/secrets.js';

// Почта админа тестов задана в vitest.config.js (ADMIN_EMAILS).
export const ADMIN = { sub: '1000', email: 'admin@example.com', name: 'Test Admin' };
export const ANN = { sub: '2001', email: 'ann@example.com', name: 'Ann Example' };
export const BOB = { sub: '2002', email: 'bob@example.com', name: null };

export async function signIn(user) {
  const token = randomSecret();
  await accountsStub(env.ACCOUNTS).startSession(user, await sha256(token));
  return `__Host-session=${token}`;
}

// Разговор, записанный в хранилище в обход API, получает владельца — админа тестов.
export const ownConversation = (conversationId) =>
  accountsStub(env.ACCOUNTS).beginMessage({
    sub: ADMIN.sub,
    conversationId,
    isNew: true,
    limit: null,
  });

// Счётчики частоты обнуляются в начале каждой минуты по часам. Проверка, начатая в конце минуты, увидела
// бы свежий счётчик вместо исчерпанного, поэтому ждёт следующей.
const MINUTE_MS = 60_000;
export async function waitForWholeWindow(neededMs = 10_000) {
  const left = MINUTE_MS - (Date.now() % MINUTE_MS);
  if (left < neededMs) await new Promise((resolve) => setTimeout(resolve, left + 50));
}

// Запрос с cookie; bindings — подмена привязок окружения.
export const requestWith = (cookie, url, init = {}, { bindings = env, ctx } = {}) =>
  app.request(url, { ...init, headers: { ...init.headers, Cookie: cookie } }, bindings, ctx);

// Лимит 10 сообщений в минуту считается на пользователя (FR-189), а тесты ниже отправляют десятки
// сообщений от одного. Счётчик остаётся настоящим, но у каждого IP-адреса запроса он свой.
const perIpLimiter = ({ MESSAGE_RATE_LIMITER: limiter }, headers) => ({
  limit: ({ key }) => limiter.limit({ key: `${key}@${headers['CF-Connecting-IP']}` }),
});

// Предел в три открытых чата (docs/specs/chat-tabs.md) этим тестам тоже мешает: они создают десятки чатов
// от одного пользователя. Сам предел проверяет chat-tabs-api.test.js.
const withoutChatLimit = (namespace) => ({
  idFromName: (name) => namespace.idFromName(name),
  get(id) {
    const stub = namespace.get(id);
    const beginMessage = (message) => stub.beginMessage({ ...message, chats: { limit: null } });
    return new Proxy(stub, {
      get: (target, name) => (name === 'beginMessage' ? beginMessage : target[name]),
    });
  },
});

// Замена app для тестов, которым вход не важен: каждый запрос — от имени админа.
export const signedInApp = {
  async request(url, init = {}, bindings = env, ctx = undefined) {
    const limiter = perIpLimiter(bindings, init.headers ?? {});
    return requestWith(await signIn(ADMIN), url, init, {
      bindings: {
        ...bindings,
        MESSAGE_RATE_LIMITER: limiter,
        ACCOUNTS: withoutChatLimit(bindings.ACCOUNTS),
      },
      ctx,
    });
  },
};
