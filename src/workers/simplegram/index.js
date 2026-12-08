// Точка входа воркера simplegram: только маршруты и middleware (ARCH-13).
// Страница чата отдаётся из public/ механизмом Static Assets, сюда приходят только запросы /api/*.

import { Hono } from 'hono';
import { handleUnexpectedError, requestContext } from '../../platform/http.js';
import { rateLimit } from '../../platform/rate-limit.js';
import { sendMessage } from './features/web-chat/api/send-message.js';

export const app = new Hono();

app.use('/api/*', requestContext());
// Проверка частоты до разбора тела и вызова модели (ADR-0002): 10 запросов за 60 с с одного IP.
app.post(
  '/api/v1/messages',
  rateLimit({ binding: 'MESSAGE_RATE_LIMITER', retryAfterSeconds: 60 }),
  sendMessage,
);
app.onError(handleUnexpectedError);

export default app;
