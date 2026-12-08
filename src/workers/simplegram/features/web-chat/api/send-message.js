// Обработчик POST /api/v1/messages. Контракт: src/contracts/http/simplegram.openapi.yaml.

import { sendMessageRequestSchema } from '../../../../../contracts/generated/simplegram.js';
import { createProblemResponse } from '../../../../../platform/problem.js';
import { logEvent } from '../../../../../platform/logger.js';
import { MODEL_CONFIG } from '../adapters/model-config.js';
import { createWorkersAiModel } from '../adapters/workers-ai-model.js';
import { ModelBadOutputError, ModelUnavailableError } from '../application/model-errors.js';
import { replyToMessage } from '../application/reply-to-message.js';
import { InvalidMessageTextError, MAX_MESSAGE_LENGTH } from '../domain/message-text.js';

export const MAX_BODY_BYTES = 8192;
const LENGTH_DETAIL = `Message must contain 1 to ${MAX_MESSAGE_LENGTH} characters.`;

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

// Поля журнала о вызове модели (OBS-06). Текст сообщения и ответа сюда не попадает (NFR-04).
function modelLogFields(startedAt, { attempts, usage, outcome }) {
  return {
    model: MODEL_CONFIG.model,
    modelMs: Date.now() - startedAt,
    attempts,
    inputTokens: usage?.inputTokens,
    outputTokens: usage?.outputTokens,
    outcome,
  };
}

// Ошибки модели превращаются в ответы контракта; подробности остаются только в журнале.
function problemFromModelError(c, error, startedAt) {
  if (error instanceof ModelUnavailableError) {
    c.set('logFields', {
      ...c.get('logFields'),
      ...modelLogFields(startedAt, { outcome: error.reason }),
    });
    logEvent('error', 'model.failed', {
      requestId: c.get('requestId'),
      reason: error.reason,
      errorName: error.cause?.name,
      errorMessage: error.cause?.message,
    });
    return createProblemResponse(503, 'MODEL_UNAVAILABLE');
  }
  if (error instanceof ModelBadOutputError) {
    const fields = { attempts: error.attempts, usage: error.usage, outcome: 'bad_output' };
    c.set('logFields', { ...c.get('logFields'), ...modelLogFields(startedAt, fields) });
    return createProblemResponse(502, 'MODEL_BAD_OUTPUT');
  }
  if (error instanceof InvalidMessageTextError) {
    return createProblemResponse(400, 'VALIDATION_ERROR', LENGTH_DETAIL);
  }
  throw error;
}

export async function sendMessage(c) {
  const { body, problem } = await readJsonBody(c);
  if (problem) return problem;

  const parsed = sendMessageRequestSchema.safeParse(trimText(body));
  if (!parsed.success) {
    return createProblemResponse(400, 'VALIDATION_ERROR', LENGTH_DETAIL);
  }

  c.set('logFields', { ...c.get('logFields'), textLength: parsed.data.text.length });
  const startedAt = Date.now();
  try {
    const result = await replyToMessage(parsed.data.text, {
      askModel: createWorkersAiModel(c.env?.AI),
      attempts: MODEL_CONFIG.attempts,
    });
    c.set('logFields', {
      ...c.get('logFields'),
      ...modelLogFields(startedAt, { ...result, outcome: 'ok' }),
    });
    return c.json({ reply: result.reply });
  } catch (error) {
    return problemFromModelError(c, error, startedAt);
  }
}
