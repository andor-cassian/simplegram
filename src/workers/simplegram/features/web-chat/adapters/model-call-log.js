// Журнал каждого вызова модели (OBS-06, FR-27): вид вызова, время, токены, исход.
// Текст промпта и ответа сюда не попадает (NFR-04). Ошибка модели — только в журнал, не в ответ API.

import { logEvent } from '../../../../../platform/logger.js';
import { modelOrDefault } from './models/all-models/model-list.js';

// onCall({ request, result, startedAt, durationMs }) — учёт вызова для статистики (FR-209).
export function withModelCallLog(askModel, requestId, onCall) {
  return async function loggedAskModel(request) {
    const startedAt = Date.now();
    const result = await askModel(request);
    const durationMs = Date.now() - startedAt;
    onCall?.({ request, result, startedAt, durationMs });
    logEvent(result.ok ? 'info' : 'error', 'model.call', {
      requestId,
      callKind: request.kind,
      model: modelOrDefault(request.model).address,
      modelMs: durationMs,
      inputTokens: result.usage?.prompt_tokens,
      outputTokens: result.usage?.completion_tokens,
      outcome: result.ok ? 'ok' : result.reason,
      errorName: result.errorName,
      errorMessage: result.errorMessage,
    });
    return result;
  };
}
