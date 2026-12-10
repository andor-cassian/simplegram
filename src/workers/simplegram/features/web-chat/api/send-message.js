// Обработчик POST /api/v1/messages. Контракт: src/contracts/http/simplegram.openapi.yaml.
// Проверяет ввод, открывает или создаёт разговор и передаёт сообщение в его Durable Object
// вместе с функцией «спросить модель» (ADR-0005). Ответ модели собирается внутри разговора.

import {
  idempotencyKeySchema,
  sendMessageRequestSchema,
} from '../../../../../contracts/generated/simplegram.js';
import { createProblemResponse } from '../../../../../platform/problem.js';
import { createConversation, openConversation } from '../adapters/conversation-store.js';
import { MODEL_CONFIG } from '../adapters/model-config.js';
import { createWorkersAiModel } from '../adapters/workers-ai-model.js';
import { MAX_MESSAGE_LENGTH } from '../domain/message-text.js';
import { withModelCallLog } from './model-call-log.js';

export const MAX_BODY_BYTES = 8192;
const LENGTH_DETAIL = `Message must contain 1 to ${MAX_MESSAGE_LENGTH} characters.`;
const REQUEST_DETAIL = `${LENGTH_DETAIL} Conversation id and Idempotency-Key must match the API contract.`;

const isJsonContentType = (value) => /^application\/json\b/i.test(value ?? '');

async function readJsonBody(c) {
  if (!isJsonContentType(c.req.header('Content-Type'))) {
    return { problem: createProblemResponse(415, 'UNSUPPORTED_MEDIA_TYPE') };
  }
  if (Number(c.req.header('Content-Length') ?? 0) > MAX_BODY_BYTES) {
    return { problem: createProblemResponse(413, 'PAYLOAD_TOO_LARGE') };
  }
  const raw = await c.req.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
    return { problem: createProblemResponse(413, 'PAYLOAD_TOO_LARGE') };
  }
  try {
    return { body: JSON.parse(raw) };
  } catch {
    return { problem: createProblemResponse(400, 'INVALID_JSON') };
  }
}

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

function responseFor(c, result, conversationId) {
  if (result.status === 'ok') return c.json({ reply: result.reply, conversationId });
  if (result.status === 'not_found') return createProblemResponse(404, 'CONVERSATION_NOT_FOUND');
  if (result.status === 'invalid')
    return createProblemResponse(400, 'VALIDATION_ERROR', LENGTH_DETAIL);
  if (result.status === 'bad_output') return createProblemResponse(502, 'MODEL_BAD_OUTPUT');
  return createProblemResponse(503, 'MODEL_UNAVAILABLE');
}

export async function sendMessage(c) {
  const { body, problem } = await readJsonBody(c);
  if (problem) return problem;

  const parsed = sendMessageRequestSchema.safeParse(trimText(body));
  const idempotency = readIdempotencyKey(c);
  if (!parsed.success || idempotency.invalid) {
    return createProblemResponse(400, 'VALIDATION_ERROR', REQUEST_DETAIL);
  }

  const { text, conversationId } = parsed.data;
  const namespace = c.env.CONVERSATIONS;
  const conversation = conversationId
    ? openConversation(namespace, conversationId)
    : createConversation(namespace);
  if (!conversation) return createProblemResponse(404, 'CONVERSATION_NOT_FOUND');

  const startedAt = Date.now();
  const askModel = withModelCallLog(createWorkersAiModel(c.env?.AI), c.get('requestId'));
  const result = await conversation.stub.sendMessage(
    { text, idempotencyKey: idempotency.key, isNew: conversation.isNew },
    askModel,
  );

  c.set('logFields', {
    ...c.get('logFields'),
    ...resultLogFields(result),
    textLength: text.length,
    model: MODEL_CONFIG.model,
    modelMs: Date.now() - startedAt,
    outcome: OUTCOME_BY_STATUS[result.status] ?? result.reason,
  });
  return responseFor(c, result, conversation.conversationId);
}
