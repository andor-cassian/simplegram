// Ограничение частоты запросов до разбора тела и бизнес-логики (SEC-02, ADR-0002).
// Ключ — IP-адрес посетителя. Он передаётся только в привязку Rate Limiting
// и не попадает в журнал и ответы (PRV-001).

import { logEvent } from './logger.js';
import { createProblemResponse } from './problem.js';

const UNKNOWN_CLIENT = 'unknown';

export function rateLimit({ binding, retryAfterSeconds }) {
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
      return createProblemResponse(503, 'MODEL_UNAVAILABLE');
    }
    if (!outcome.success) {
      c.set('logFields', { ...c.get('logFields'), outcome: 'rate_limited' });
      return createProblemResponse(429, 'RATE_LIMITED', undefined, {
        'Retry-After': String(retryAfterSeconds),
      });
    }
    await next();
  };
}
