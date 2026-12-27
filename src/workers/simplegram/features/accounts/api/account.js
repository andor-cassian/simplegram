// Текущий пользователь и выход (FR-182, FR-184). Контракт: src/contracts/http/simplegram.openapi.yaml,
// операции getCurrentUser и logout.

import { logEvent } from '../../../../../platform/logger.js';
import { accountsStub } from '../adapters/accounts-store.js';
import { sha256 } from '../adapters/secrets.js';
import { clearSession, readSession } from './session-cookie.js';

export async function getCurrentUser(c) {
  const { sub, name, email, role } = c.get('user');
  const conversationId = await accountsStub(c.env.ACCOUNTS).latestConversation(sub);
  c.header('Cache-Control', 'no-store');
  return c.json({ name, email, role, conversationId });
}

export async function logout(c) {
  await accountsStub(c.env.ACCOUNTS).endSession(await sha256(readSession(c)));
  clearSession(c);
  logEvent('info', 'auth.logout', { requestId: c.get('requestId') });
  return c.body(null, 204);
}
