// Фоновое извлечение закреплённых фактов после ответа (этап 9, FR-96, FR-100, FR-105, ADR-0011).
// Воркер запускает извлечение отдельным обращением к Durable Object разговора внутри waitUntil:
// входящий запрос остаётся открытым до конца извлечения (FM-053), а ответ посетителю его не ждёт.
// Без ExecutionContext (вызов app.request в тестах этапов 3–8) извлечение не запускается:
// фоновой работе негде продолжиться после ответа.

import { executionContext } from '../../../../../platform/execution-context.js';
import { logEvent } from '../../../../../platform/logger.js';

// Журнал без текстов фактов и пары (FR-27, FR-105).
function logExtraction(result, requestId, durationMs) {
  const tokens = {
    inputTokens: result.usage?.inputTokens,
    outputTokens: result.usage?.outputTokens,
  };
  if (result.status === 'ok') {
    logEvent('info', 'facts.extracted', {
      requestId,
      saved: result.saved,
      outdated: result.outdated,
      rejected: result.rejected,
      ...tokens,
      durationMs,
    });
    return;
  }
  logEvent('warn', 'facts.extract_failed', {
    requestId,
    reason: result.reason ?? result.status,
    ...tokens,
    durationMs,
  });
}

async function runExtraction(stub, message, { askModel, onFinished }) {
  const startedAt = Date.now();
  let result;
  try {
    result = await stub.extractFacts(message, askModel);
  } catch (error) {
    result = { status: 'failed', reason: 'error', errorName: error?.name };
  }
  logExtraction(result, message.requestId, Date.now() - startedAt);
  await onFinished?.();
}

// message: { sequence, policy, prompts, requestId } — пара, по которой извлекать, и действующие
// настройки. onFinished — учёт вызова после извлечения (FR-212). Возвращает true, если извлечение запущено.
export function startFactsExtraction(c, stub, message, model) {
  const ctx = executionContext(c);
  if (!ctx) return false;
  ctx.waitUntil(runExtraction(stub, message, model));
  return true;
}
