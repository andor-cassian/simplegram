// Ошибки API в формате RFC 9457 (CON-05). Коды перечислены в контрактах src/contracts/http/.

const TITLES = {
  INVALID_JSON: 'Invalid JSON',
  VALIDATION_ERROR: 'Invalid message',
  PAYLOAD_TOO_LARGE: 'Payload too large',
  UNSUPPORTED_MEDIA_TYPE: 'Unsupported media type',
  RATE_LIMITED: 'Too many requests',
  INTERNAL_ERROR: 'Internal error',
  MODEL_BAD_OUTPUT: 'Invalid model output',
  MODEL_UNAVAILABLE: 'Model unavailable',
  CONVERSATION_NOT_FOUND: 'Conversation not found',
};

const toKebabCase = (code) => code.toLowerCase().replaceAll('_', '-');

export function createProblemResponse(status, code, detail, headers = {}) {
  const problem = {
    type: `/problems/${toKebabCase(code)}`,
    title: TITLES[code] ?? code,
    status,
    code,
    ...(detail ? { detail } : {}),
  };
  return new Response(JSON.stringify(problem), {
    status,
    headers: { ...headers, 'Content-Type': 'application/problem+json' },
  });
}
