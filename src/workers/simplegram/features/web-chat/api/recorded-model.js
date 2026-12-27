// Модель разговора для запроса: журнал каждого вызова и учёт для статистики (docs/specs/statistics.md).

import { executionContext } from '../../../../../platform/execution-context.js';
import { createCallRecorder } from '../../statistics/adapters/call-recorder.js';
import { withModelCallLog } from '../adapters/model-call-log.js';
import { createWorkersAiModel } from '../adapters/workers-ai-model.js';

export function openRecordedModel(c, { stub, conversationId }, modelConfig) {
  const requestId = c.get('requestId');
  const recorder = createCallRecorder({
    namespace: c.env.STATISTICS,
    source: { requestId, sub: c.get('user').sub, conversationId },
    saveTexts: (texts) => stub.saveModelCalls(texts),
  });
  const model = createWorkersAiModel(c.env.AI, modelConfig);
  return { askModel: withModelCallLog(model, requestId, recorder.add), recorder };
}

// Учёт вызовов ответа — после ответа пользователю (FR-212, NFR-62); без ExecutionContext (тесты) — до.
// Нового разговора после неудачного вызова нет и не было, во всех других случаях он должен быть.
export function recordReplyCalls(c, recorder, { isNew, status }) {
  const recording = recorder.flush({ wasSaved: !isNew || status === 'ok' });
  const ctx = executionContext(c);
  if (!ctx) return recording;
  ctx.waitUntil(recording);
  return undefined;
}
