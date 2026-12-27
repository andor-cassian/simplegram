// Клиент API чатов пользователей (UI-08). Контракт: src/contracts/http/simplegram.openapi.yaml.
// Почта передаётся только в теле запроса: адреса могут попасть в журнал (FR-206).

const USERS_URL = '/api/v1/admin/users';
const CHATS_URL = '/api/v1/admin/conversations';
const TIMEOUT_MS = 15_000;
// Удаление ждёт ответа модели, если она сейчас отвечает в этом чате (до 40 с).
const DELETE_TIMEOUT_MS = 60_000;

const STATUS_BY_CODE = { 401: 'denied', 403: 'denied', 404: 'notFound' };

// { status: 'ok', body } | { status: 'denied' | 'notFound' | 'failed' }.
async function call(url, options = {}, timeout = TIMEOUT_MS) {
  try {
    const response = await fetch(url, {
      cache: 'no-store',
      ...options,
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) return { status: STATUS_BY_CODE[response.status] ?? 'failed' };
    return { status: 'ok', body: response.status === 204 ? null : await response.json() };
  } catch (error) {
    console.warn('Admin request failed.', error.name);
    return { status: 'failed' };
  }
}

const remove = (url) => call(url, { method: 'DELETE' }, DELETE_TIMEOUT_MS);

// Без query — весь список: пустую строку контракт не принимает (undefined в JSON не попадает).
export const searchUsers = ({ query, cursor }) =>
  call(`${USERS_URL}/search`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: query || undefined, cursor: cursor ?? undefined }),
  });

export const loadUserChats = (userId) => call(`${USERS_URL}/${userId}/conversations`);
export const loadChat = (chatId) => call(`${CHATS_URL}/${chatId}/messages`);
export const deleteChat = (chatId) => remove(`${CHATS_URL}/${chatId}`);
export const deleteUser = (userId) => remove(`${USERS_URL}/${userId}`);
