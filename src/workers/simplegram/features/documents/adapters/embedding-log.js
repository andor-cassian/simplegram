// Учёт вызовов эмбеддингов: журнал и Statistics, вид embed, без текста (FR-246, OBS-06).

import { logEvent } from '../../../../../platform/logger.js';
import { statisticsStub } from '../../statistics/adapters/statistics-store.js';
import { neuronsOf, utcDay } from '../../statistics/domain/call-record.js';
import { EMBEDDING_MODEL } from './embedding-model.js';

export async function recordEmbedding(
  namespace,
  { documentId, sub, texts, tokens, startedAt, result },
) {
  const durationMs = Date.now() - startedAt;
  const outcome = result.ok ? 'ok' : result.outcome;
  const usage = { inputTokens: result.ok ? tokens : null, outputTokens: result.ok ? 0 : null };
  const neurons = neuronsOf(usage, EMBEDDING_MODEL.neurons);
  logEvent(result.ok ? 'info' : 'error', 'document.embedding', {
    documentId,
    model: EMBEDDING_MODEL.id,
    outcome,
    chunks: texts,
    inputTokens: usage.inputTokens,
    neurons,
    durationMs,
    errorName: result.errorName,
    errorMessage: result.errorMessage,
  });
  const call = {
    id: crypto.randomUUID().replaceAll('-', ''),
    at: startedAt,
    day: utcDay(startedAt),
    requestId: documentId,
    kind: 'embed',
    model: EMBEDDING_MODEL.id,
    outcome,
    ...usage,
    neurons,
    durationMs,
    sub,
    conversationId: null,
  };
  try {
    await statisticsStub(namespace).record([call]);
  } catch (error) {
    // Сбой учёта не останавливает обработку (FR-209).
    logEvent('error', 'statistics.record_failed', { documentId, calls: 1, errorName: error?.name });
  }
}
