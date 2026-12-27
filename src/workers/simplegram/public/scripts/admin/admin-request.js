// Запрос к API админки (UI-08): общий для страниц «User chats» и «Statistics».

const TIMEOUT_MS = 15_000;
const STATUS_BY_CODE = { 401: 'denied', 403: 'denied', 404: 'notFound' };

// { status: 'ok', body } | { status: 'denied' | 'notFound' | 'failed' }.
export async function requestAdmin(url, options = {}, timeout = TIMEOUT_MS) {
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
