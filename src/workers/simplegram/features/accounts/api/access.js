// Кто обращается к API и что ему можно (FR-183, FR-186, FR-187, FR-190). Отказ по умолчанию: операция,
// которой нет в списке открытых, требует сессию или служебный ключ.

import { logEvent } from '../../../../../platform/logger.js';
import { createProblemResponse } from '../../../../../platform/problem.js';
import { accountsStub } from '../adapters/accounts-store.js';
import { isSameSecret, sha256 } from '../adapters/secrets.js';
import { ROLE, SERVICE_OWNER, roleOf } from '../domain/account-rules.js';
import { readSession } from './session-cookie.js';

const OPEN_OPERATIONS = new Set(['GET /api/v1/settings']);
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const BEARER = /^Bearer (.+)$/;

// Журнал отказа без почты, имени, sub и сессии (FR-191).
function denied(c, status, code) {
  logEvent('warn', 'auth.denied', { requestId: c.get('requestId'), status, method: c.req.method });
  return createProblemResponse(status, code);
}

// Пользователь по cookie: { sub, email, name, role } или null. Роль считается при каждом запросе,
// поэтому снятые права пропадают сразу (AC-210).
export async function userFromSession(c) {
  const token = readSession(c);
  if (!token) return null;
  const user = await accountsStub(c.env.ACCOUNTS).findSession(await sha256(token));
  return user && { ...user, role: roleOf(user.email, c.env.ADMIN_EMAILS) };
}

async function serviceFromKey(c, header) {
  const [, key] = BEARER.exec(header) ?? [];
  const isValid = Boolean(key && c.env.CHECK_TOKEN) && (await isSameSecret(key, c.env.CHECK_TOKEN));
  return isValid ? { sub: SERVICE_OWNER, role: ROLE.service } : null;
}

// Изменяющий запрос с чужого сайта (AC-213). Вторая защита после SameSite=Lax. Без Origin приходят
// только запросы не из браузера.
export async function sameOriginOnly(c, next) {
  const origin = c.req.header('Origin');
  const isForeign = origin !== undefined && origin !== new URL(c.req.url).origin;
  if (isForeign && !SAFE_METHODS.has(c.req.method)) return denied(c, 403, 'FORBIDDEN');
  return next();
}

export async function authenticate(c, next) {
  if (OPEN_OPERATIONS.has(`${c.req.method} ${c.req.path}`)) return next();
  const header = c.req.header('Authorization');
  const user = header === undefined ? await userFromSession(c) : await serviceFromKey(c, header);
  if (!user) return denied(c, 401, 'UNAUTHENTICATED');
  c.set('user', user);
  return next();
}

export const allowRoles =
  (...roles) =>
  async (c, next) =>
    roles.includes(c.get('user').role) ? next() : denied(c, 403, 'FORBIDDEN');
