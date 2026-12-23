// Точка входа воркера simplegram: только маршруты и middleware (ARCH-13).
// Страница чата отдаётся из public/ механизмом Static Assets, сюда приходят только запросы /api/*.

import { Hono } from 'hono';
import { handleUnexpectedError, requestContext } from '../../platform/http.js';
import { rateLimit } from '../../platform/rate-limit.js';
import {
  deleteConversation,
  getConversationMessages,
} from './features/web-chat/api/conversations.js';
import { sendMessage } from './features/web-chat/api/send-message.js';
import {
  getAdminSettings,
  getTokenAccuracy,
  getPublicSettings,
  updateAdminSettings,
} from './features/settings/api/admin-settings.js';

// Класс Durable Object разговора экспортируется из точки входа: так его находит привязка
// CONVERSATIONS в wrangler.toml (ADR-0005).
export { Conversation } from './features/web-chat/adapters/conversation-object.js';
export { Settings } from './features/settings/adapters/settings-object.js';

export const app = new Hono();

app.use('/api/*', requestContext());
// Проверка частоты до разбора тела и вызова модели (ADR-0002): 10 запросов за 60 с с одного IP.
app.post(
  '/api/v1/messages',
  rateLimit({ binding: 'MESSAGE_RATE_LIMITER', retryAfterSeconds: 60 }),
  sendMessage,
);
// История и удаление разговора модель не вызывают, частота не ограничивается (ADR-0002, TM-011).
app.get('/api/v1/conversations/:conversationId/messages', getConversationMessages);
app.delete('/api/v1/conversations/:conversationId', deleteConversation);
// Настройки (ADR-0006). Аутентификации нет до ДЗ 3, раздел 3 (решение инженера, TM-016);
// сохранения ограничены отдельным счётчиком частоты (FR-39). Чтения — своим, общим на три адреса:
// поток чтений не доходит до единственного объекта Settings (FR-126, TM-040).
const settingsReadLimit = rateLimit({
  binding: 'SETTINGS_READ_RATE_LIMITER',
  retryAfterSeconds: 60,
  unavailableCode: 'SETTINGS_UNAVAILABLE',
});
app.get('/api/v1/settings', settingsReadLimit, getPublicSettings);
app.get('/api/v1/admin/settings', settingsReadLimit, getAdminSettings);
app.get('/api/v1/admin/token-accuracy', settingsReadLimit, getTokenAccuracy);
app.put(
  '/api/v1/admin/settings',
  rateLimit({
    binding: 'SETTINGS_RATE_LIMITER',
    retryAfterSeconds: 60,
    unavailableCode: 'SETTINGS_UNAVAILABLE',
  }),
  updateAdminSettings,
);
app.onError(handleUnexpectedError);

export default app;
