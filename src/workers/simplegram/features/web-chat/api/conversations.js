// Обработчики разговора (FR-22, FR-23, FR-24). Контракт: src/contracts/http/simplegram.openapi.yaml,
// операции getConversations, getConversationMessages, closeConversation и deleteConversation. Модель не вызывается, ограничения
// частоты нет (ADR-0002, TM-011): неверный формат отклоняется до обращения к Durable Object.
// Чужой разговор отвечает так же, как несуществующий: 404 (FR-183).

import { conversationIdSchema } from '../../../../../contracts/generated/simplegram.js';
import { logEvent } from '../../../../../platform/logger.js';
import { createProblemResponse } from '../../../../../platform/problem.js';
import { accountsStub } from '../../accounts/adapters/accounts-store.js';
import { readChatSettings } from '../../settings/adapters/settings-store.js';
import { openConversation } from '../adapters/conversation-store.js';
import { modelOrDefault } from '../adapters/models/all-models/model-list.js';
import { tabTitle } from '../domain/tab-title.js';

const ID_DETAIL = 'Conversation id must be 64 lowercase hexadecimal characters.';

// Идентификатор из пути: { conversationId } или { problem }.
function idFromPath(c) {
  const conversationId = c.req.param('conversationId');
  if (conversationIdSchema.safeParse(conversationId).success) return { conversationId };
  return { problem: createProblemResponse(400, 'VALIDATION_ERROR', ID_DETAIL) };
}

// Разговор из пути запроса или готовый ответ с ошибкой.
async function conversationFromPath(c) {
  const { conversationId, problem } = idFromPath(c);
  if (problem) return { problem };
  const conversation = openConversation(c.env.CONVERSATIONS, conversationId);
  const isOwn =
    conversation &&
    (await accountsStub(c.env.ACCOUNTS).ownsConversation(c.get('user').sub, conversationId));
  if (!isOwn) return { problem: createProblemResponse(404, 'CONVERSATION_NOT_FOUND') };
  return { conversation };
}

// Действующий срок хранения: разговор, истёкший по нему, не показывается (FR-40, AC-47).
async function retention(c) {
  const { chat } = await readChatSettings(c.env, c.get('requestId'));
  return { retentionDays: chat.policy.retentionDays };
}

// Вкладка одного чата или null, если он истёк. Сбой одного чата не прячет остальные: у него нет
// названия, а открыть его можно.
async function tabOf(c, id, policy) {
  try {
    const { stub } = openConversation(c.env.CONVERSATIONS, id);
    const tab = await stub.getTab(policy);
    if (tab.status !== 'ok') return null;
    return { id, title: tabTitle(tab.text), model: modelOrDefault(tab.model).shortName };
  } catch (error) {
    logEvent('error', 'conversation.tab_failed', {
      requestId: c.get('requestId'),
      errorName: error?.name,
    });
    return { id, title: null, model: null };
  }
}

// Открытые чаты для вкладок (docs/specs/chat-tabs.md, FR-269…FR-271).
export async function getConversations(c) {
  const { chat } = await readChatSettings(c.env, c.get('requestId'));
  const { retentionDays } = chat.policy;
  const { sub } = c.get('user');
  const ids = await accountsStub(c.env.ACCOUNTS).openConversations({ sub, retentionDays });
  const tabs = await Promise.all(ids.map((id) => tabOf(c, id, { retentionDays })));
  c.header('Cache-Control', 'no-store');
  return c.json({
    conversations: tabs.filter(Boolean),
    newConversationModel: modelOrDefault(chat.replyModels?.active).shortName,
  });
}

// Закрыть чат (FR-276): данные остаются до конца срока хранения.
export async function closeConversation(c) {
  const { conversationId, problem } = idFromPath(c);
  if (problem) return problem;
  const { sub } = c.get('user');
  const isClosed = await accountsStub(c.env.ACCOUNTS).closeConversation(sub, conversationId);
  return isClosed ? c.body(null, 204) : createProblemResponse(404, 'CONVERSATION_NOT_FOUND');
}

export async function getConversationMessages(c) {
  const { conversation, problem } = await conversationFromPath(c);
  if (problem) return problem;

  const result = await conversation.stub.getHistory(await retention(c));
  if (result.status !== 'ok') return createProblemResponse(404, 'CONVERSATION_NOT_FOUND');

  c.set('logFields', { ...c.get('logFields'), pairs: result.messages.length });
  c.header('Cache-Control', 'no-store');
  const { messages, truncated, model } = result;
  return c.json({ messages, truncated, model: modelOrDefault(model).name });
}

export async function deleteConversation(c) {
  const { conversation, problem } = await conversationFromPath(c);
  if (problem) return problem;

  const result = await conversation.stub.remove(await retention(c));
  await accountsStub(c.env.ACCOUNTS).forgetConversation(conversation.conversationId);
  if (result.status !== 'ok') return createProblemResponse(404, 'CONVERSATION_NOT_FOUND');
  return c.body(null, 204);
}
