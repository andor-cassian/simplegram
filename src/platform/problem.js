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
  USER_NOT_FOUND: 'User not found',
  CALL_NOT_FOUND: 'Call not found',
  DOCUMENT_NOT_FOUND: 'Document not found',
  DOCUMENT_EXISTS: 'Document already exists',
  CANNOT_DELETE_SELF: 'You cannot delete yourself',
  UNAUTHENTICATED: 'Sign in required',
  FORBIDDEN: 'Not allowed',
  DAILY_LIMIT_REACHED: 'Daily message limit reached',
  CHAT_LIMIT_REACHED: 'Too many open chats',
  SETTINGS_CONFLICT: 'Settings were changed',
  SETTINGS_UNAVAILABLE: 'Settings unavailable',
};

const toKebabCase = (code) => code.toLowerCase().replaceAll('_', '-');

// options.headers — заголовки ответа; options.extensions — дополнительные поля ошибки из контракта,
// например field у VALIDATION_ERROR.
export function createProblemResponse(
  status,
  code,
  detail,
  { headers = {}, extensions = {} } = {},
) {
  const problem = {
    type: `/problems/${toKebabCase(code)}`,
    title: TITLES[code] ?? code,
    status,
    code,
    ...(detail ? { detail } : {}),
    ...extensions,
  };
  return new Response(JSON.stringify(problem), {
    status,
    headers: { ...headers, 'Content-Type': 'application/problem+json' },
  });
}
