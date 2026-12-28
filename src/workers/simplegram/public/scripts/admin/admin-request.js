// Запрос к API админки (UI-08): общий для страниц админки, кроме настроек.

const TIMEOUT_MS = 15_000;
const STATUS_BY_CODE = { 401: 'denied', 403: 'denied', 404: 'notFound' };

async function readProblem(response) {
  try {
    return await response.json();
  } catch {
    // Ответ не от воркера: причина неизвестна, остаётся общий текст ошибки.
    return {};
  }
}

// { status: 'ok', body } | { status: 'denied' | 'notFound' | 'failed', code?, detail? }: код и причина —
// из ответа сервера, если он дошёл.
export async function requestAdmin(url, options = {}, timeout = TIMEOUT_MS) {
  try {
    const response = await fetch(url, {
      cache: 'no-store',
      ...options,
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) {
      const { code, detail } = await readProblem(response);
      return { status: STATUS_BY_CODE[response.status] ?? 'failed', code, detail };
    }
    return { status: 'ok', body: response.status === 204 ? null : await response.json() };
  } catch (error) {
    console.warn('Admin request failed.', error.name);
    return { status: 'failed' };
  }
}
