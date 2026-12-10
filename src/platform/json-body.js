// Чтение тела запроса JSON с проверкой типа и размера (CON-08). Общее для всех изменяющих операций API.

import { createProblemResponse } from './problem.js';

const isJsonContentType = (value) => /^application\/json\b/i.test(value ?? '');

// { body } или { problem } — готовый ответ 415, 413 или 400 INVALID_JSON.
export async function readJsonBody(c, maxBytes) {
  if (!isJsonContentType(c.req.header('Content-Type'))) {
    return { problem: createProblemResponse(415, 'UNSUPPORTED_MEDIA_TYPE') };
  }
  if (Number(c.req.header('Content-Length') ?? 0) > maxBytes) {
    return { problem: createProblemResponse(413, 'PAYLOAD_TOO_LARGE') };
  }
  const raw = await c.req.text();
  if (new TextEncoder().encode(raw).byteLength > maxBytes) {
    return { problem: createProblemResponse(413, 'PAYLOAD_TOO_LARGE') };
  }
  try {
    return { body: JSON.parse(raw) };
  } catch {
    return { problem: createProblemResponse(400, 'INVALID_JSON') };
  }
}
