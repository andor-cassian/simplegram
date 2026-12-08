// Клиент API: единственное место, где страница обращается к серверу (UI-08).
// Контракт: src/contracts/http/simplegram.openapi.yaml.

const MESSAGES_URL = '/api/v1/messages';
// Сервер ждёт модель до 20 с, браузер — до 30 с (NFR-11).
const TIMEOUT_MS = 30_000;

const REASON_BY_STATUS = { 429: 'rateLimited', 503: 'unavailable' };

function failureFromStatus(status) {
  const reason = REASON_BY_STATUS[status] ?? (status >= 500 ? 'server' : 'rejected');
  return { isSent: false, reason };
}

function failureFromNetworkError(error) {
  if (error.name === 'TimeoutError') return { isSent: false, reason: 'server' };
  return { isSent: false, reason: navigator.onLine ? 'server' : 'offline' };
}

export async function postMessage(text) {
  let response;
  try {
    response = await fetch(MESSAGES_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    return failureFromNetworkError(error);
  }
  if (!response.ok) return failureFromStatus(response.status);

  try {
    const { reply } = await response.json();
    return { isSent: true, reply };
  } catch (error) {
    console.warn('Unexpected response from server.', error.name);
    return { isSent: false, reason: 'server' };
  }
}
