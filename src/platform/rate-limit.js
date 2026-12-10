// Ограничение частоты запросов до разбора тела и бизнес-логики (SEC-02, ADR-0002).
// Ключ — IP-адрес посетителя. Он передаётся только в привязку Rate Limiting
// и не попадает в журнал и ответы (PRV-001).

import { logEvent } from './logger.js';
import { createProblemResponse } from './problem.js';

const UNKNOWN_CLIENT = 'unknown';

// unavailableCode — код ответа 503, если проверка частоты не работает: у сообщений модель
// недоступна (MODEL_UNAVAILABLE), у сохранения настроек — хранилище (SETTINGS_UNAVAILABLE).
export function rateLimit({ binding, retryAfterSeconds, unavailableCode = 'MODEL_UNAVAILABLE' }) {
  return async (c, next) => {
    const key = c.req.header('CF-Connecting-IP') ?? UNKNOWN_CLIENT;
    let outcome;
    try {
      outcome = await c.env[binding].limit({ key });
    } catch (error) {
      // Отказ по умолчанию: без работающей проверки частоты модель не вызывается.
      logEvent('error', 'rate_limit.failed', {
        requestId: c.get('requestId'),
        errorName: error?.name,
      });
      return createProblemResponse(503, unavailableCode);
    }
    if (!outcome.success) {
      c.set('logFields', { ...c.get('logFields'), outcome: 'rate_limited' });
      return createProblemResponse(429, 'RATE_LIMITED', undefined, {
        headers: { 'Retry-After': String(retryAfterSeconds) },
      });
    }
    await next();
  };
}
