// Обработчик POST /api/v1/messages. Контракт: src/contracts/http/simplegram.openapi.yaml.

import { sendMessageRequestSchema } from '../../../../../contracts/generated/simplegram.js';
import { createProblemResponse } from '../../../../../platform/problem.js';
import { acceptMessage } from '../application/accept-message.js';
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

export async function sendMessage(c) {
  const { body, problem } = await readJsonBody(c);
  if (problem) return problem;

  const parsed = sendMessageRequestSchema.safeParse(trimText(body));
  if (!parsed.success) {
    return createProblemResponse(400, 'VALIDATION_ERROR', LENGTH_DETAIL);
  }

  try {
    const { reply, textLength } = acceptMessage(parsed.data.text);
    c.set('logFields', { textLength });
    return c.json({ reply });
  } catch (error) {
    if (error instanceof InvalidMessageTextError) {
      return createProblemResponse(400, 'VALIDATION_ERROR', LENGTH_DETAIL);
    }
    throw error;
  }
}
