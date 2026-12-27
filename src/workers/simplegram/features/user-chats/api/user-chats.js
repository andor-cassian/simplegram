// Чаты пользователей для админа (docs/specs/user-chats.md). Контракт:
// src/contracts/http/simplegram.openapi.yaml, операции searchUsers, getUserConversations,
// getUserConversationMessages, deleteUserConversation, deleteUser. Роль админа проверяет index.js.
// В журнал не попадают почта, имя, sub, текст и идентификаторы (FR-207).

import {
  conversationIdSchema,
  searchUsersRequestSchema,
  userIdSchema,
} from '../../../../../contracts/generated/simplegram.js';
import { readJsonBody } from '../../../../../platform/json-body.js';
import { logEvent } from '../../../../../platform/logger.js';
import { createProblemResponse } from '../../../../../platform/problem.js';
import { accountsStub } from '../../accounts/adapters/accounts-store.js';
import { readChatSettings } from '../../settings/adapters/settings-store.js';
import { statisticsStub } from '../../statistics/adapters/statistics-store.js';
import { openConversation } from '../../web-chat/adapters/conversation-store.js';
import { modelOrDefault } from '../../web-chat/adapters/models/all-models/model-list.js';
import { deleteUserWithChats } from '../application/delete-user.js';

const MAX_BODY_BYTES = 1024;
const SEARCH_DETAIL = 'Search text must contain 1 to 100 characters.';
const USER_ID_DETAIL = 'User id must be 32 lowercase hexadecimal characters.';
const CHAT_ID_DETAIL = 'Conversation id must be 64 lowercase hexadecimal characters.';
const INCOMPLETE_DETAIL = 'Some chats could not be deleted. Repeat to finish.';

const toIso = (time) => new Date(time).toISOString();
const accountsOf = (c) => accountsStub(c.env.ACCOUNTS);

function jsonNoStore(c, body) {
  c.header('Cache-Control', 'no-store');
  return c.json(body);
}

async function retention(c) {
  const { chat } = await readChatSettings(c.env, c.get('requestId'));
  return { retentionDays: chat.policy.retentionDays };
}

export async function searchUsers(c) {
  const { body, problem } = await readJsonBody(c, MAX_BODY_BYTES);
  if (problem) return problem;
  const parsed = searchUsersRequestSchema.safeParse(body);
  if (!parsed.success) return createProblemResponse(400, 'VALIDATION_ERROR', SEARCH_DETAIL);

  const { retentionDays } = await retention(c);
  const { users, nextCursor } = await accountsOf(c).searchUsers({ ...parsed.data, retentionDays });
  const { sub: selfSub } = c.get('user');
  return jsonNoStore(c, {
    users: users.map(({ sub, lastLoginAt, ...user }) => ({
      ...user,
      lastLoginAt: toIso(lastLoginAt),
      isSelf: sub === selfSub,
    })),
    nextCursor,
  });
}

// Идентификатор из пути: { userId } или { problem }.
function userIdFromPath(c) {
  const userId = c.req.param('userId');
  if (userIdSchema.safeParse(userId).success) return { userId };
  return { problem: createProblemResponse(400, 'VALIDATION_ERROR', USER_ID_DETAIL) };
}

export async function getUserConversations(c) {
  const { userId, problem } = userIdFromPath(c);
  if (problem) return problem;
  const { retentionDays } = await retention(c);
  const conversations = await accountsOf(c).listConversations({ userId, retentionDays });
  if (!conversations) return createProblemResponse(404, 'USER_NOT_FOUND');
  return jsonNoStore(c, {
    conversations: conversations.map(({ id, startedAt, lastMessageAt }) => ({
      id,
      startedAt: toIso(startedAt),
      lastMessageAt: toIso(lastMessageAt),
    })),
  });
}

// Чат пользователя из пути запроса или готовый ответ с ошибкой.
async function userConversationFromPath(c) {
  const conversationId = c.req.param('conversationId');
  if (!conversationIdSchema.safeParse(conversationId).success) {
    return { problem: createProblemResponse(400, 'VALIDATION_ERROR', CHAT_ID_DETAIL) };
  }
  const conversation = openConversation(c.env.CONVERSATIONS, conversationId);
  const isKnown = conversation && (await accountsOf(c).hasUserConversation(conversationId));
  if (!isKnown) return { problem: createProblemResponse(404, 'CONVERSATION_NOT_FOUND') };
  return { conversation };
}

const logAdmin = (c, event, fields = {}) =>
  logEvent('info', event, { requestId: c.get('requestId'), ...fields });

export async function getUserConversationMessages(c) {
  const { conversation, problem } = await userConversationFromPath(c);
  if (problem) return problem;
  const result = await conversation.stub.getHistory(await retention(c));
  if (result.status !== 'ok') return createProblemResponse(404, 'CONVERSATION_NOT_FOUND');
  logAdmin(c, 'admin.chat_read', { pairs: result.messages.length });
  const { messages, truncated, model } = result;
  return jsonNoStore(c, { messages, truncated, model: modelOrDefault(model).name });
}

export async function deleteUserConversation(c) {
  const { conversation, problem } = await userConversationFromPath(c);
  if (problem) return problem;
  const result = await conversation.stub.remove(await retention(c));
  await accountsOf(c).forgetConversation(conversation.conversationId);
  if (result.status !== 'ok') return createProblemResponse(404, 'CONVERSATION_NOT_FOUND');
  logAdmin(c, 'admin.chat_deleted');
  return c.body(null, 204);
}

export async function deleteUser(c) {
  const { userId, problem } = userIdFromPath(c);
  if (problem) return problem;
  const policy = await retention(c);
  const result = await deleteUserWithChats(
    { userId, selfSub: c.get('user').sub },
    {
      accounts: accountsOf(c),
      forgetStatistics: (sub) => statisticsStub(c.env.STATISTICS).forgetUser(sub),
      // Чат, который уже истёк, — не ошибка: remove отвечает not_found.
      removeConversation: (id) => openConversation(c.env.CONVERSATIONS, id).stub.remove(policy),
    },
  );
  if (result.status === 'not_found') return createProblemResponse(404, 'USER_NOT_FOUND');
  if (result.status === 'self') return createProblemResponse(409, 'CANNOT_DELETE_SELF');
  const { removed, failed } = result;
  if (result.status !== 'ok') {
    logEvent('error', 'admin.user_delete_incomplete', {
      requestId: c.get('requestId'),
      removed,
      failed,
    });
    return createProblemResponse(500, 'INTERNAL_ERROR', INCOMPLETE_DETAIL);
  }
  logAdmin(c, 'admin.user_deleted', { chats: removed });
  return c.body(null, 204);
}
