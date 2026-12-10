// Обработчик POST /api/v1/messages. Контракт: src/contracts/http/simplegram.openapi.yaml.
// Проверяет ввод, читает действующие настройки (ADR-0006), открывает или создаёт разговор и передаёт
// сообщение в его Durable Object вместе с настройками и функцией «спросить модель» (ADR-0005).

import {
  idempotencyKeySchema,
  sendMessageRequestSchema,
} from '../../../../../contracts/generated/simplegram.js';
import { readJsonBody } from '../../../../../platform/json-body.js';
import { createProblemResponse } from '../../../../../platform/problem.js';
import { readChatSettings } from '../../settings/adapters/settings-store.js';
import { createConversation, openConversation } from '../adapters/conversation-store.js';
import { MODEL_CONFIG } from '../adapters/model-config.js';
import { createWorkersAiModel } from '../adapters/workers-ai-model.js';
import { withModelCallLog } from './model-call-log.js';

export const MAX_BODY_BYTES = 8192;
const lengthDetail = (max) => `Message must contain 1 to ${max} characters.`;
const CONTRACT_DETAIL =
  'Message text, conversation id and Idempotency-Key must match the API contract.';

// Пробелы по краям удаляются до проверки длины (FR-03), поэтому схема проверяет уже обрезанный текст.
function trimText(body) {
  const isObject = typeof body === 'object' && body !== null && !Array.isArray(body);
  if (!isObject || typeof body.text !== 'string') return body;
  return { ...body, text: body.text.trim() };
}

function readIdempotencyKey(c) {
  const header = c.req.header('Idempotency-Key');
  if (header === undefined) return { key: undefined };
  return idempotencyKeySchema.safeParse(header).success ? { key: header } : { invalid: true };
}

// Поля журнала запроса (OBS-06, FR-27): без текста, ответа, сводки и идентификатора разговора.
function resultLogFields(result) {
  return {
    attempts: result.attempts,
    inputTokens: result.usage?.inputTokens,
    outputTokens: result.usage?.outputTokens,
    memoryStep: result.memoryStep,
    promptChars: result.promptChars,
    windowSize: result.windowSize,
    summaryChars: result.summaryChars,
    replayed: result.replayed,
    failedCall: result.kind,
  };
}

const OUTCOME_BY_STATUS = {
  ok: 'ok',
  not_found: 'not_found',
  invalid: 'invalid',
  bad_output: 'bad_output',
};

function responseFor(c, result, conversationId, maxLength) {
  if (result.status === 'ok') return c.json({ reply: result.reply, conversationId });
  if (result.status === 'not_found') return createProblemResponse(404, 'CONVERSATION_NOT_FOUND');
  if (result.status === 'invalid')
    return createProblemResponse(400, 'VALIDATION_ERROR', lengthDetail(maxLength));
  if (result.status === 'bad_output') return createProblemResponse(502, 'MODEL_BAD_OUTPUT');
  return createProblemResponse(503, 'MODEL_UNAVAILABLE');
}

export async function sendMessage(c) {
  const { body, problem } = await readJsonBody(c, MAX_BODY_BYTES);
  if (problem) return problem;

  const parsed = sendMessageRequestSchema.safeParse(trimText(body));
  const idempotency = readIdempotencyKey(c);
  if (!parsed.success || idempotency.invalid) {
    return createProblemResponse(400, 'VALIDATION_ERROR', CONTRACT_DETAIL);
  }

  const { text, conversationId } = parsed.data;
  const namespace = c.env.CONVERSATIONS;
  const conversation = conversationId
    ? openConversation(namespace, conversationId)
    : createConversation(namespace);
  if (!conversation) return createProblemResponse(404, 'CONVERSATION_NOT_FOUND');

  const settings = await readChatSettings(c.env, c.get('requestId'));
  const { policy, prompts, modelConfig } = settings.chat;
  const startedAt = Date.now();
  const askModel = withModelCallLog(
    createWorkersAiModel(c.env?.AI, modelConfig),
    c.get('requestId'),
  );
  const result = await conversation.stub.sendMessage(
    { text, idempotencyKey: idempotency.key, isNew: conversation.isNew, policy, prompts },
    askModel,
  );

  c.set('logFields', {
    ...c.get('logFields'),
    ...resultLogFields(result),
    textLength: text.length,
    model: MODEL_CONFIG.model,
    modelMs: Date.now() - startedAt,
    settingsVersion: settings.version,
    settingsMs: settings.settingsMs,
    outcome: OUTCOME_BY_STATUS[result.status] ?? result.reason,
  });
  return responseFor(c, result, conversation.conversationId, policy.maxMessageLength);
}
