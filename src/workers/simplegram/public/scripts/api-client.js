// Клиент API: единственное место, где страница обращается к серверу (UI-08).
// Контракт: src/contracts/http/simplegram.openapi.yaml.

const MESSAGES_URL = '/api/v1/messages';
const conversationUrl = (conversationId) =>
  `/api/v1/conversations/${encodeURIComponent(conversationId)}`;

// Сервер ждёт каждый вызов ответа до 30 с, все вместе — до 40 с, браузер — до 45 с (NFR-11).
const TIMEOUT_MS = 45_000;

// 404 при отправке: разговора на сервере уже нет (FR-24); 401: сессия закончилась (AC-202); 409: уже
// открыто три чата (FR-268).
const REASON_BY_STATUS = {
  401: 'signedOut',
  404: 'expired',
  409: 'chatLimit',
  429: 'rateLimited',
  503: 'unavailable',
};

function failureFromStatus(status) {
  const reason = REASON_BY_STATUS[status] ?? (status >= 500 ? 'server' : 'rejected');
  return { isSent: false, reason };
}

// 400 с текстом сервера: например, сообщение длиннее лимита в токенах (FR-49). Текст выводится
// только через textContent.
async function rejectedWithDetail(response) {
  const problem = await readJson(response);
  const detail = typeof problem?.detail === 'string' ? problem.detail : undefined;
  return { isSent: false, reason: 'rejected', detail };
}

// 429: слишком часто или исчерпан дневной лимит, тогда resetAt — время сброса (FR-189).
async function failureFrom429(response) {
  const problem = await readJson(response);
  if (problem?.code !== 'DAILY_LIMIT_REACHED') return failureFromStatus(response.status);
  return { isSent: false, reason: 'dailyLimit', resetAt: problem.resetAt };
}

function failureFromNetworkError(error) {
  if (error.name === 'TimeoutError') return { isSent: false, reason: 'server' };
  return { isSent: false, reason: navigator.onLine ? 'server' : 'offline' };
}

// Ответ сервера или null, если сервер недоступен.
async function call(url, options = {}) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    console.warn('Request failed.', error.name);
    return null;
  }
}

async function readJson(response) {
  try {
    return await response.json();
  } catch (error) {
    console.warn('Unexpected response from server.', error.name);
    return null;
  }
}

// Без conversationId сервер начинает новый разговор (FR-16). Idempotency-Key один на сообщение,
// поэтому Retry после потерянного ответа не создаёт вторую пару (CON-07).
export async function postMessage({ text, conversationId, idempotencyKey }) {
  let response;
  try {
    response = await fetch(MESSAGES_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(conversationId ? { text, conversationId } : { text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    return failureFromNetworkError(error);
  }
  if (response.status === 400) return rejectedWithDetail(response);
  if (response.status === 429) return failureFrom429(response);
  if (!response.ok) return failureFromStatus(response.status);

  const body = await readJson(response);
  if (!body) return { isSent: false, reason: 'server' };
  const { reply, conversationId: id, model } = body;
  return { isSent: true, reply, conversationId: id, model };
}

// История разговора (FR-22): { status: 'ok', messages, truncated, model } | { status: 'notFound' | 'failed' }.
export async function loadHistory(conversationId) {
  const response = await call(`${conversationUrl(conversationId)}/messages`, { cache: 'no-store' });
  if (response?.status === 404) return { status: 'notFound' };
  if (!response?.ok) return { status: 'failed' };

  const body = await readJson(response);
  if (!Array.isArray(body?.messages)) return { status: 'failed' };
  const { messages, truncated, model } = body;
  return { status: 'ok', messages, truncated: truncated === true, model };
}

// Открытые чаты для вкладок (FR-271): { conversations: [{ id, title, model }], newConversationModel } или null.
export async function loadConversations() {
  const response = await call('/api/v1/conversations', { cache: 'no-store' });
  if (!response?.ok) return null;
  const body = await readJson(response);
  return Array.isArray(body?.conversations) ? body : null;
}

// Закрыть чат (FR-276). Чата уже нет (404) — цель достигнута.
export async function closeConversation(conversationId) {
  const response = await call(`${conversationUrl(conversationId)}/close`, { method: 'POST' });
  return response !== null && (response.ok || response.status === 404);
}

// Действующие лимит длины и срок хранения (FR-40) или null, если узнать не удалось (AC-51).
export async function loadPublicSettings() {
  const response = await call('/api/v1/settings', { cache: 'no-store' });
  if (!response?.ok) return null;
  const body = await readJson(response);
  const isValid = Number.isInteger(body?.maxMessageLength) && Number.isInteger(body?.retentionDays);
  return isValid ? body : null;
}
