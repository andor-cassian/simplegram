// Владелец разговора и дневной лимит вокруг отправки сообщения (FR-183, FR-189).

import { logEvent } from '../../../../../platform/logger.js';
import { accountsStub } from '../adapters/accounts-store.js';
import { dailyLimitOf } from '../domain/account-rules.js';

// Ответ уже получен: сбой учёта его не отменяет. Время последнего сообщения поправит следующее.
async function finish(c, accounts, message) {
  try {
    await accounts.finishMessage(message);
  } catch (error) {
    logEvent('error', 'accounts.finish_failed', {
      requestId: c.get('requestId'),
      errorName: error?.name,
    });
  }
}

// send — отправка, findSaved — сохранённый ответ на то же сообщение: повтор доступен и после лимита.
// Возвращает результат отправки, { status: 'not_found' } или { status: 'daily_limit', resetAt }.
export async function withMessageQuota(c, { conversationId, isNew }, { send, findSaved }) {
  const { sub, role } = c.get('user');
  const accounts = accountsStub(c.env.ACCOUNTS);
  const begun = await accounts.beginMessage({
    sub,
    conversationId,
    isNew,
    limit: dailyLimitOf(role),
  });
  if (begun.status === 'daily_limit') return (await findSaved()) ?? begun;
  if (begun.status !== 'ok') return begun;
  let result;
  try {
    result = await send();
    return result;
  } finally {
    const isSaved = result?.status === 'ok';
    const isCounted = isSaved && !result.replayed;
    await finish(c, accounts, { sub, conversationId, day: begun.day, isSaved, isCounted });
  }
}
