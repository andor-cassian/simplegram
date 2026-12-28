// Владелец разговора и дневной лимит вокруг отправки сообщения (FR-183, FR-189).

import { logEvent } from '../../../../../platform/logger.js';
import { accountsStub } from '../adapters/accounts-store.js';
import { chatLimitOf, dailyLimitOf } from '../domain/account-rules.js';

// Ответ уже получен: сбой учёта его не отменяет. Время последнего сообщения поправит следующее.
// Если админ удалил чат, пока модель отвечала, сохранённая пара удаляется (FR-200).
async function finish(c, accounts, { message, discard }) {
  try {
    const { isForgotten } = await accounts.finishMessage(message);
    if (isForgotten) await discard();
  } catch (error) {
    logEvent('error', 'accounts.finish_failed', {
      requestId: c.get('requestId'),
      errorName: error?.name,
    });
  }
}

// send — отправка, findSaved — сохранённый ответ на то же сообщение: повтор доступен и после лимита.
// discard — удаление разговора, у которого не стало владельца.
// retentionDays — действующий срок хранения: истёкший чат места не занимает (FR-268).
// Возвращает результат отправки, { status: 'not_found' | 'chat_limit' } или { status: 'daily_limit', resetAt }.
export async function withMessageQuota(c, conversation, { retentionDays, ...actions }) {
  const { conversationId, isNew } = conversation;
  const { send, findSaved, discard } = actions;
  const { sub, role } = c.get('user');
  const accounts = accountsStub(c.env.ACCOUNTS);
  const begun = await accounts.beginMessage({
    sub,
    conversationId,
    isNew,
    limit: dailyLimitOf(role),
    chats: { limit: chatLimitOf(role), retentionDays },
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
    const message = { sub, conversationId, day: begun.day, isSaved, isCounted };
    await finish(c, accounts, { message, discard });
  }
}
