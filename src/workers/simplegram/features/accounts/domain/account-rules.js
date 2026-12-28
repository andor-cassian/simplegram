// Правила входа, прав и дневного лимита (docs/specs/google-login.md). Без HTTP, хранилища и криптографии.

export const DAY_MS = 24 * 60 * 60 * 1000;

// Срок сессии — от входа, не продлевается (FR-181).
export const SESSION_DAYS = 7;
export const SESSION_MS = SESSION_DAYS * DAY_MS;

// Сообщений в сутки на пользователя, счёт с 00:00 UTC, как у нейронов (FR-189).
export const DAILY_MESSAGE_LIMIT = 30;

// Открытых чатов у одного пользователя (docs/specs/chat-tabs.md, FR-268).
export const OPEN_CHAT_LIMIT = 3;

// Чат без сохранённого ответа занимает место, только пока модель может отвечать (до 40 с): после сбоя
// воркера запись осталась бы и держала место зря.
export const PENDING_CHAT_MS = 2 * 60 * 1000;

// Запись о владельце хранится дольше разговора (не больше 7 дней, FR-40): истёкший разговор ещё узнаётся
// и удаляется при обращении, если его будильник не сработал (FM-009).
export const OWNER_RECORD_MS = 14 * DAY_MS;

export const ROLE = Object.freeze({ user: 'user', admin: 'admin', service: 'service' });

// Владелец разговоров проверки чата. У Google sub — только цифры, совпасть с ним он не может.
export const SERVICE_OWNER = 'service:check';

export const utcDay = (now) => new Date(now).toISOString().slice(0, 10);
export const nextReset = (now) => (Math.floor(now / DAY_MS) + 1) * DAY_MS;

const normalizeEmail = (email) => email.trim().toLowerCase();

// Почты админов перечислены через запятую или пробел. Нет секрета — нет админов (FR-186).
export function roleOf(email, adminEmails) {
  const admins = (adminEmails ?? '').split(/[\s,;]+/).filter(Boolean);
  return admins.map(normalizeEmail).includes(normalizeEmail(email)) ? ROLE.admin : ROLE.user;
}

// Лимит действует только на обычного пользователя (FR-189).
export const dailyLimitOf = (role) => (role === ROLE.user ? DAILY_MESSAGE_LIMIT : null);

// Проверка после релиза создаёт чаты сама и вкладок не видит (FR-280).
export const chatLimitOf = (role) => (role === ROLE.service ? null : OPEN_CHAT_LIMIT);
