// Точка входа воркера stellargram: только маршруты и middleware (ARCH-13).
// Файлы из public/ отдаёт Static Assets; сюда приходят /, /admin, /admin/*, /auth/* и /api/* (wrangler.toml).

import { Hono } from 'hono';
import { handleUnexpectedError, requestContext } from '../../platform/http.js';
import { rateLimit } from '../../platform/rate-limit.js';
import { allowRoles, authenticate, sameOriginOnly } from './features/accounts/api/access.js';
import { getCurrentUser, logout } from './features/accounts/api/account.js';
import { finishGoogleLogin, loginFailed, startGoogleLogin } from './features/accounts/api/login.js';
import { showAdminPage, showHome } from './features/accounts/api/pages.js';
import { ROLE } from './features/accounts/domain/account-rules.js';
import {
  deleteDocument,
  getDocument,
  getDocuments,
  processDocument,
  updateChunking,
  uploadDocument,
} from './features/documents/api/documents.js';
import {
  closeConversation,
  deleteConversation,
  getConversationMessages,
  getConversations,
} from './features/web-chat/api/conversations.js';
import { sendMessage } from './features/web-chat/api/send-message.js';
import {
  getAdminSettings,
  getTokenAccuracy,
  getPublicSettings,
  updateAdminSettings,
} from './features/settings/api/admin-settings.js';
import {
  deleteUser,
  deleteUserConversation,
  getUserConversationMessages,
  getUserConversations,
  searchUsers,
} from './features/user-chats/api/user-chats.js';

import {
  getStatisticsCall,
  getStatisticsCalls,
  getStatisticsDay,
  getStatisticsDays,
} from './features/statistics/api/statistics.js';

// Классы Durable Object экспортируются из точки входа: так их находят привязки в wrangler.toml
// (ADR-0005, ADR-0006, ADR-0016, ADR-0019).
export { Conversation } from './features/web-chat/adapters/conversation-object.js';
export { Settings } from './features/settings/adapters/settings-object.js';
export { Accounts } from './features/accounts/adapters/accounts-object.js';
export { Statistics } from './features/statistics/adapters/statistics-object.js';
export { DocumentProcessor } from './features/documents/adapters/document-processor.js';

export const app = new Hono();

app.use(requestContext());

// Страницы и вход (docs/specs/google-login.md, ADR-0016).
app.get('/', showHome);
app.get('/admin', showAdminPage('/admin'));
app.get('/admin/chats', showAdminPage('/admin/chats'));
app.get('/admin/statistics', showAdminPage('/admin/statistics'));
app.get('/admin/documents', showAdminPage('/admin/documents'));
app.get('/auth/google/login', startGoogleLogin);
app.get(
  '/auth/google/callback',
  rateLimit({
    binding: 'LOGIN_RATE_LIMITER',
    onRejected: (c, reason) => loginFailed(c, 'unavailable', reason),
  }),
  finishGoogleLogin,
);

// Любая операция API без сессии — 401, кроме списка открытых в access.js.
app.use('/api/*', sameOriginOnly, authenticate);
const people = allowRoles(ROLE.user, ROLE.admin);
app.get('/api/v1/me', people, getCurrentUser);
app.post('/api/v1/auth/logout', people, logout);

// Проверка частоты до разбора тела и вызова модели: 10 запросов за 60 с от пользователя (FR-189).
app.post(
  '/api/v1/messages',
  rateLimit({
    binding: 'MESSAGE_RATE_LIMITER',
    retryAfterSeconds: 60,
    keyOf: (c) => c.get('user').sub,
  }),
  sendMessage,
);
// История и удаление разговора модель не вызывают, частота не ограничивается (ADR-0002, TM-011).
app.get('/api/v1/conversations', people, getConversations);
app.get('/api/v1/conversations/:conversationId/messages', people, getConversationMessages);
app.post('/api/v1/conversations/:conversationId/close', people, closeConversation);
app.delete('/api/v1/conversations/:conversationId', deleteConversation);

// Настройки (ADR-0006): админка — только админу (FR-187). Сохранения ограничены отдельным счётчиком
// частоты (FR-39). Чтения — своим, общим на три адреса: поток чтений не доходит до единственного
// объекта Settings (FR-126, TM-040).
const settingsReadLimit = rateLimit({
  binding: 'SETTINGS_READ_RATE_LIMITER',
  retryAfterSeconds: 60,
  unavailableCode: 'SETTINGS_UNAVAILABLE',
});
app.get('/api/v1/settings', settingsReadLimit, getPublicSettings);
app.use('/api/v1/admin/*', allowRoles(ROLE.admin));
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
// Чаты пользователей (docs/specs/user-chats.md): только админу, модель не вызывается.
app.post('/api/v1/admin/users/search', searchUsers);
app.get('/api/v1/admin/users/:userId/conversations', getUserConversations);
app.delete('/api/v1/admin/users/:userId', deleteUser);
app.get('/api/v1/admin/conversations/:conversationId/messages', getUserConversationMessages);
app.delete('/api/v1/admin/conversations/:conversationId', deleteUserConversation);
// Статистика (docs/specs/statistics.md): только чтение и только админу, модель не вызывается.
app.get('/api/v1/admin/statistics/days', getStatisticsDays);
app.get('/api/v1/admin/statistics/days/:day', getStatisticsDay);
app.get('/api/v1/admin/statistics/days/:day/calls', getStatisticsCalls);
app.get('/api/v1/admin/statistics/calls/:callId', getStatisticsCall);
// Документы для поиска (docs/specs/manage-documents.md): только админу, обработка идёт в фоне.
app.get('/api/v1/admin/documents', getDocuments);
app.post('/api/v1/admin/documents', uploadDocument);
app.put('/api/v1/admin/documents/chunking', updateChunking);
app.get('/api/v1/admin/documents/:documentId', getDocument);
app.delete('/api/v1/admin/documents/:documentId', deleteDocument);
app.post('/api/v1/admin/documents/:documentId/process', processDocument);
app.onError(handleUnexpectedError);

export default app;
