// Ошибки API в формате RFC 9457 (CON-05). Коды перечислены в контрактах src/contracts/http/.

const TITLES = {
  INVALID_JSON: 'Invalid JSON',
  VALIDATION_ERROR: 'Invalid message',
  PAYLOAD_TOO_LARGE: 'Payload too large',
  UNSUPPORTED_MEDIA_TYPE: 'Unsupported media type',
  INTERNAL_ERROR: 'Internal error',
};

const toKebabCase = (code) => code.toLowerCase().replaceAll('_', '-');

export function createProblemResponse(status, code, detail) {
  const problem = {
    type: `/problems/${toKebabCase(code)}`,
    title: TITLES[code] ?? code,
    status,
    code,
    ...(detail ? { detail } : {}),
  };
  return new Response(JSON.stringify(problem), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  });
}
