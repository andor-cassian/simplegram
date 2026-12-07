// Общие middleware HTTP: идентификатор запроса, журнал запроса, обработка непредвиденных ошибок.

import { logEvent } from './logger.js';
import { createProblemResponse } from './problem.js';

export const REQUEST_ID_HEADER = 'X-Request-Id';

export function requestContext() {
  return async (c, next) => {
    const requestId = crypto.randomUUID();
    const startedAt = Date.now();
    c.set('requestId', requestId);
    c.set('logFields', {});

    await next();

    c.res.headers.set(REQUEST_ID_HEADER, requestId);
    logEvent('info', 'request.completed', {
      requestId,
      method: c.req.method,
      path: c.req.path,
      status: c.res.status,
      durationMs: Date.now() - startedAt,
      ...c.get('logFields'),
    });
  };
}

// Детали ошибки попадают только в журнал, наружу уходит общий ответ INTERNAL_ERROR.
export function handleUnexpectedError(error, c) {
  logEvent('error', 'request.failed', {
    requestId: c.get('requestId'),
    path: c.req.path,
    errorName: error?.name,
    errorMessage: error?.message,
  });
  return createProblemResponse(500, 'INTERNAL_ERROR');
}
