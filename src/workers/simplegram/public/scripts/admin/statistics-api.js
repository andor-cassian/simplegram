// Клиент API статистики (UI-08). Контракт: src/contracts/http/simplegram.openapi.yaml.

import { requestAdmin } from './admin-request.js';

const URL = '/api/v1/admin/statistics';

export const loadDays = () => requestAdmin(`${URL}/days`);
export const loadCall = (callId) => requestAdmin(`${URL}/calls/${callId}`);
export const loadCalls = (day, cursor) =>
  requestAdmin(`${URL}/days/${day}/calls${cursor ? `?cursor=${cursor}` : ''}`);

// День открывается целиком: итоги и первая страница вызовов.
export async function loadDay(day) {
  const [totals, calls] = await Promise.all([requestAdmin(`${URL}/days/${day}`), loadCalls(day)]);
  const broken = [totals, calls].find(({ status }) => status !== 'ok');
  return broken ?? { status: 'ok', body: { ...totals.body, ...calls.body } };
}
