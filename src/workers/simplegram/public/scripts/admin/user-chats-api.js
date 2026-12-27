// Клиент API чатов пользователей (UI-08). Контракт: src/contracts/http/simplegram.openapi.yaml.
// Почта передаётся только в теле запроса: адреса могут попасть в журнал (FR-206).

import { requestAdmin } from './admin-request.js';

const USERS_URL = '/api/v1/admin/users';
const CHATS_URL = '/api/v1/admin/conversations';
// Удаление ждёт ответа модели, если она сейчас отвечает в этом чате (до 40 с).
const DELETE_TIMEOUT_MS = 60_000;

const remove = (url) => requestAdmin(url, { method: 'DELETE' }, DELETE_TIMEOUT_MS);

// Без query — весь список: пустую строку контракт не принимает (undefined в JSON не попадает).
export const searchUsers = ({ query, cursor }) =>
  requestAdmin(`${USERS_URL}/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: query || undefined, cursor: cursor ?? undefined }),
  });

export const loadUserChats = (userId) => requestAdmin(`${USERS_URL}/${userId}/conversations`);
export const loadChat = (chatId) => requestAdmin(`${CHATS_URL}/${chatId}/messages`);
export const deleteChat = (chatId) => remove(`${CHATS_URL}/${chatId}`);
export const deleteUser = (userId) => remove(`${USERS_URL}/${userId}`);
