// Помощники приёмочных тестов чатов пользователей (не тесты). Изменять только по явному запросу
// инженера (DEV-03). Добавлены с разрешения инженера 2026-12-27.

import { env } from 'cloudflare:workers';
import { runInDurableObject } from 'cloudflare:test';
import {
  userConversationsSchema,
  userListSchema,
} from '../../../contracts/generated/simplegram.js';
import { requestWith } from '../../support/session.js';
import { API, scriptedAi } from './api.js';

export const USERS = `${API}/admin/users`;
export const CHATS = `${API}/admin/conversations`;
export const UNKNOWN_USER = 'f'.repeat(32);
export const freeLimiter = { limit: async () => ({ success: true }) };
export const DELETE = { method: 'DELETE' };
export const jsonPost = (body) => ({
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

export const send = (cookie, body, ai = scriptedAi()) =>
  requestWith(cookie, `${API}/messages`, jsonPost(body), {
    bindings: { ...env, AI: ai, MESSAGE_RATE_LIMITER: freeLimiter },
  });
export const startChat = async (cookie, text, ai) =>
  (await (await send(cookie, { text }, ai)).json()).conversationId;
export const me = async (cookie) => (await requestWith(cookie, `${API}/me`)).json();
export const ownHistory = (cookie, id) =>
  requestWith(cookie, `${API}/conversations/${id}/messages`);

export const search = (cookie, body = {}) => requestWith(cookie, `${USERS}/search`, jsonPost(body));
export const findUsers = async (cookie, body) =>
  userListSchema.parse(await (await search(cookie, body)).json());
export const findUser = async (cookie, query) => (await findUsers(cookie, { query })).users[0];
export const chatsOf = async (cookie, userId) =>
  userConversationsSchema.parse(
    await (await requestWith(cookie, `${USERS}/${userId}/conversations`)).json(),
  ).conversations;
export const readChat = (cookie, id) => requestWith(cookie, `${CHATS}/${id}/messages`);

// Что осталось в хранилище разговора: таблицы с данными, без API.
export const storedPairs = (id) =>
  runInDurableObject(env.CONVERSATIONS.get(env.CONVERSATIONS.idFromString(id)), (_, state) => {
    const [table] = state.storage.sql
      .exec("SELECT name FROM sqlite_master WHERE name = 'state'")
      .toArray();
    return table ? state.storage.sql.exec("SELECT 1 FROM state WHERE key = 'meta'").toArray() : [];
  });

// Хранилище разговоров, где у перечисленных разговоров не работает удаление.
export const brokenRemoval = (brokenIds) => ({
  newUniqueId: () => env.CONVERSATIONS.newUniqueId(),
  idFromString: (id) => env.CONVERSATIONS.idFromString(id),
  get(id) {
    const stub = env.CONVERSATIONS.get(id);
    if (!brokenIds.includes(id.toString())) return stub;
    return { remove: () => Promise.reject(new Error('storage is down')) };
  },
});
