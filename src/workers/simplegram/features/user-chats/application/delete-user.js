// Удаление пользователя вместе с его чатами (FR-201, FR-202). Порядок: сессии, чаты, запись.
// Запись удаляется последней, поэтому после сбоя пользователь остаётся в списке и удаление повторяют.

const PARALLEL_REMOVALS = 10;

async function removeAll(ids, removeConversation) {
  const removed = [];
  for (let start = 0; start < ids.length; start += PARALLEL_REMOVALS) {
    const batch = ids.slice(start, start + PARALLEL_REMOVALS);
    const results = await Promise.allSettled(batch.map(removeConversation));
    removed.push(...batch.filter((_, index) => results[index].status === 'fulfilled'));
  }
  return removed;
}

// { status: 'ok' | 'not_found' | 'self' | 'incomplete', removed, failed }.
export async function deleteUserWithChats({ userId, selfSub }, { accounts, removeConversation }) {
  const begun = await accounts.beginUserRemoval(userId, selfSub);
  if (begun.status !== 'ok') return begun;
  const { conversationIds } = begun;
  const removed = await removeAll(conversationIds, removeConversation);
  const { status } = await accounts.finishUserRemoval(userId, removed);
  return { status, removed: removed.length, failed: conversationIds.length - removed.length };
}
