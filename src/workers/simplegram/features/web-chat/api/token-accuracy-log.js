// Точность подсчёта токенов для ответа (docs/specs/token-accuracy.md, ADR-0009): предупреждение
// о расхождении сразу (FR-78), образец — в объект настроек после ответа посетителю (FR-76, FR-77).
// Коэффициенты на бюджет не влияют; сбой здесь ответ посетителю не меняет (FM-039).

import { logEvent } from '../../../../../platform/logger.js';
import { settingsStub } from '../../settings/adapters/settings-store.js';
import { accuracySample, isDrift, sampleRatio } from '../../settings/domain/token-accuracy.js';

// waitUntil, если запрос пришёл от Workers. Без ExecutionContext (вызов app.request в тестах)
// Hono бросает ошибку при обращении к c.executionCtx — тогда запись выполняется до ответа.
function executionContext(c) {
  try {
    return c.executionCtx;
  } catch (error) {
    if (error instanceof Error) return null;
    throw error;
  }
}

async function recordSample(c, sample, requestId) {
  try {
    await settingsStub(c.env.SETTINGS).recordTokenSample(sample);
  } catch (error) {
    logEvent('warn', 'tokens.accuracy_record_failed', { requestId, errorName: error?.name });
  }
}

// result — ответ объекта разговора со status 'ok'. Возвращает обещание записи или null.
export function trackTokenAccuracy(c, result, driftWarningPercent) {
  const sample = accuracySample(result);
  if (!sample) return null;
  const requestId = c.get('requestId');
  if (isDrift(sample, driftWarningPercent)) {
    logEvent('warn', 'tokens.accuracy_drift', {
      requestId,
      roughTokens: sample.rough,
      promptTokens: sample.tokenizer,
      replyInputTokens: sample.actual,
      ratio: Math.round(sampleRatio(sample) * 1000) / 1000,
      driftWarningPercent,
    });
  }
  const recording = recordSample(c, sample, requestId);
  const ctx = executionContext(c);
  if (ctx) {
    ctx.waitUntil(recording);
    return null;
  }
  return recording;
}
