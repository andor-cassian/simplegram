// Точка входа воркера simplegram: только маршруты и middleware (ARCH-13).
// Страница чата отдаётся из public/ механизмом Static Assets, сюда приходят только запросы /api/*.

import { Hono } from 'hono';
import { handleUnexpectedError, requestContext } from '../../platform/http.js';
import { sendMessage } from './features/web-chat/api/send-message.js';

export const app = new Hono();

app.use('/api/*', requestContext());
app.post('/api/v1/messages', sendMessage);
app.onError(handleUnexpectedError);

export default app;
