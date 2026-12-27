// Клиент API админки: единственное место, где страница админки обращается к серверу (UI-08).
// Контракт: src/contracts/http/simplegram.openapi.yaml, операции getAdminSettings, updateAdminSettings и getTokenAccuracy.

const SETTINGS_URL = '/api/v1/admin/settings';
const TOKEN_ACCURACY_URL = '/api/v1/admin/token-accuracy';
const TIMEOUT_MS = 15_000;
const DENIED = new Set([401, 403]);

async function call(options, url = SETTINGS_URL) {
  try {
    return await fetch(url, {
      cache: 'no-store',
      ...options,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch (error) {
    console.warn('Admin request failed.', error.name);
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

// { ok: true, state } | { ok: false, isDenied } — isDenied: сессии или прав админа больше нет.
export async function loadAdminSettings() {
  const response = await call({});
  if (DENIED.has(response?.status)) return { ok: false, isDenied: true };
  const state = response?.ok ? await readJson(response) : null;
  return state ? { ok: true, state } : { ok: false };
}

const REASON_BY_STATUS = {
  400: 'invalid',
  401: 'signedOut',
  403: 'signedOut',
  409: 'conflict',
  429: 'rateLimited',
};

// { ok: true, state } | { ok: false, reason: 'invalid' | 'signedOut' | 'conflict' | 'rateLimited' | 'failed', field?, detail? }.
export async function saveAdminSettings(body) {
  const response = await call({
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response) return { ok: false, reason: 'failed' };
  if (response.ok) {
    const state = await readJson(response);
    return state ? { ok: true, state } : { ok: false, reason: 'failed' };
  }
  const reason = REASON_BY_STATUS[response.status] ?? 'failed';
  if (reason !== 'invalid') return { ok: false, reason };
  const problem = await readJson(response);
  return { ok: false, reason, field: problem?.field, detail: problem?.detail };
}

// Точность подсчёта токенов (FR-79). { ok: true, accuracy } | { ok: false }.
export async function loadTokenAccuracy() {
  const response = await call({}, TOKEN_ACCURACY_URL);
  const accuracy = response?.ok ? await readJson(response) : null;
  return accuracy ? { ok: true, accuracy } : { ok: false };
}
