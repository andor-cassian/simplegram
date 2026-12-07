// Клиент API: единственное место, где страница обращается к серверу (UI-08).
// Контракт: src/contracts/http/simplegram.openapi.yaml.

const MESSAGES_URL = '/api/v1/messages';
const TIMEOUT_MS = 10_000;

function failureFromStatus(status) {
  return { isSent: false, reason: status >= 500 ? 'server' : 'rejected' };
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
