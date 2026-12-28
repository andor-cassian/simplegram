// Статистика вызовов модели для админа (docs/specs/statistics.md). Контракт:
// src/contracts/http/simplegram.openapi.yaml, операции getStatisticsDays, getStatisticsDay,
// getStatisticsCalls, getStatisticsCall. Роль админа проверяет index.js.

import {
  statisticsCallIdSchema,
  statisticsCursorValueSchema,
  statisticsDayIdSchema,
} from '../../../../../contracts/generated/simplegram.js';
import { createProblemResponse } from '../../../../../platform/problem.js';
import { openTokenizer } from '../../../../../platform/tokenizer/open-tokenizer.js';
import { accountsStub } from '../../accounts/adapters/accounts-store.js';
import { SERVICE_OWNER } from '../../accounts/domain/account-rules.js';
import { EMBEDDING_MODEL } from '../../documents/adapters/embedding-model.js';
import { RERANKER_MODEL } from '../../documents/adapters/reranker-model.js';
import { readChatSettings } from '../../settings/adapters/settings-store.js';
import { openConversation } from '../../web-chat/adapters/conversation-store.js';
import { modelOrDefault } from '../../web-chat/adapters/models/all-models/model-list.js';
import { statisticsStub } from '../adapters/statistics-store.js';
import { callParts } from '../domain/call-parts.js';
import { DAILY_LIMIT_NEURONS, nextReset, roundNeurons } from '../domain/call-record.js';

const invalid = (detail) => createProblemResponse(400, 'VALIDATION_ERROR', detail);
const statisticsOf = (c) => statisticsStub(c.env.STATISTICS);
const isDay = (day) => statisticsDayIdSchema.safeParse(day).success;

function jsonNoStore(c, body) {
  c.header('Cache-Control', 'no-store');
  return c.json(body);
}

// Имена берутся при чтении: удалённого пользователя в статистике назвать уже нечем (AC-239).
async function peopleBySub(c, rows) {
  const subs = [...new Set(rows.map(({ sub }) => sub).filter(Boolean))];
  const users = await accountsStub(c.env.ACCOUNTS).findUsers(subs);
  const known = new Map(users.map((user) => [user.sub, user]));
  return (sub) => {
    if (sub === SERVICE_OWNER) return { who: 'service', userId: null, name: null, email: null };
    const user = known.get(sub);
    if (!user) return { who: 'deleted', userId: null, name: null, email: null };
    return { who: 'user', userId: user.id, name: user.name, email: user.email };
  };
}

// Все удалённые — одной строкой.
function mergeDeleted(people) {
  const deleted = people.filter(({ who }) => who === 'deleted');
  if (deleted.length < 2) return people;
  const sum = (field) => deleted.reduce((total, row) => total + row[field], 0);
  const merged = { ...deleted[0], calls: sum('calls'), neurons: sum('neurons') };
  return [...people.filter(({ who }) => who !== 'deleted'), merged].sort(
    (a, b) => b.neurons - a.neurons,
  );
}

const SEARCH_MODELS = [EMBEDDING_MODEL, RERANKER_MODEL];
const modelName = (id) =>
  (SEARCH_MODELS.find((model) => model.id === id) ?? modelOrDefault(id)).name;

const withRounded = (row) => ({ ...row, neurons: roundNeurons(row.neurons) });

export async function getStatisticsDays(c) {
  const days = await statisticsOf(c).days();
  return jsonNoStore(c, {
    days: days.map(withRounded),
    dailyLimitNeurons: DAILY_LIMIT_NEURONS,
    resetAt: new Date(nextReset(Date.now())).toISOString(),
  });
}

export async function getStatisticsDay(c) {
  const day = c.req.param('day');
  if (!isDay(day)) return invalid('Day must look like 2026-12-27.');
  const { kinds, people } = await statisticsOf(c).day(day);
  const personOf = await peopleBySub(c, people);
  const named = people.map(({ sub, ...totals }) => ({ ...personOf(sub), ...totals }));
  return jsonNoStore(c, {
    day,
    kinds: kinds.map(withRounded),
    people: mergeDeleted(named).map(withRounded),
  });
}

export async function getStatisticsCalls(c) {
  const day = c.req.param('day');
  const cursor = c.req.query('cursor');
  const isValid =
    isDay(day) && (cursor === undefined || statisticsCursorValueSchema.safeParse(cursor).success);
  if (!isValid) return invalid('Day or cursor has a wrong format.');
  const { calls, nextCursor } = await statisticsOf(c).calls({ day, cursor });
  const personOf = await peopleBySub(c, calls);
  return jsonNoStore(c, {
    calls: calls.map(({ sub, at, model, neurons, ...call }) => {
      const { who, name, email } = personOf(sub);
      return {
        ...call,
        at: new Date(at).toISOString(),
        model: modelName(model),
        neurons: neurons === null ? null : roundNeurons(neurons),
        who,
        name,
        email,
      };
    }),
    nextCursor,
  });
}

export async function getStatisticsCall(c) {
  const callId = c.req.param('callId');
  if (!statisticsCallIdSchema.safeParse(callId).success) {
    return invalid('Call id must be 32 lowercase hexadecimal characters.');
  }
  const found = await statisticsOf(c).findCall(callId);
  if (!found) return createProblemResponse(404, 'CALL_NOT_FOUND');
  const conversation =
    found.conversationId && openConversation(c.env.CONVERSATIONS, found.conversationId);
  if (!conversation) return createProblemResponse(404, 'CONVERSATION_NOT_FOUND');
  const { chat } = await readChatSettings(c.env, c.get('requestId'));
  const result = await conversation.stub.getModelCall(callId, chat.policy);
  if (result.status !== 'ok') return createProblemResponse(404, 'CONVERSATION_NOT_FOUND');
  if (!result.call) return createProblemResponse(404, 'CALL_NOT_FOUND');
  const { kind, output } = result.call;
  const tokenizer = openTokenizer({ requestId: c.get('requestId') });
  return jsonNoStore(c, { kind, parts: callParts(result.call, tokenizer.count), output });
}
