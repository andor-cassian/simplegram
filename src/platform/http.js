// Общие middleware HTTP: идентификатор запроса, журнал запроса, обработка непредвиденных ошибок.

import { logEvent } from './logger.js';
import { createProblemResponse } from './problem.js';

export const REQUEST_ID_HEADER = 'X-Request-Id';

// Длинные шестнадцатеричные идентификаторы в пути — ключи доступа (например, к разговору):
// в журнал они не попадают (FR-27, PRV-003).
const SECRET_SEGMENT = /[0-9a-fA-F]{32,}/g;
export const loggablePath = (path) => path.replace(SECRET_SEGMENT, ':id');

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
      path: loggablePath(c.req.path),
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
    path: loggablePath(c.req.path),
    errorName: error?.name,
    errorMessage: error?.message,
  });
  return createProblemResponse(500, 'INTERNAL_ERROR');
}
