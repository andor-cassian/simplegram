// Клиент API входа (UI-08). Контракт: src/contracts/http/simplegram.openapi.yaml, операции
// getCurrentUser и logout.

const TIMEOUT_MS = 15_000;

async function call(url, options) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    console.warn('Account request failed.', error.name);
    return null;
  }
}

// { status: 'ok', user } | { status: 'signedOut' | 'failed' }.
export async function loadUser() {
  const response = await call('/api/v1/me', { cache: 'no-store' });
  if (response?.status === 401) return { status: 'signedOut' };
  if (!response?.ok) return { status: 'failed' };
  try {
    return { status: 'ok', user: await response.json() };
  } catch (error) {
    console.warn('Unexpected response from server.', error.name);
    return { status: 'failed' };
  }
}

// Сессии уже нет (401) — цель достигнута.
export async function signOut() {
  const response = await call('/api/v1/auth/logout', { method: 'POST' });
  return response !== null && (response.ok || response.status === 401);
}
