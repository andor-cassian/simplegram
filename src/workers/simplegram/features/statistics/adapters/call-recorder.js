// Учёт вызовов модели (FR-209, FR-212). Вызовы собираются во время работы и записываются после неё:
// тексты — в хранилище своего разговора, числа — в объект статистики. Сбой учёта — только в журнал.

import { logEvent } from '../../../../../platform/logger.js';
import { modelOrDefault } from '../../web-chat/adapters/models/all-models/model-list.js';
import { neuronsOf, utcDay } from '../domain/call-record.js';
import { statisticsStub } from './statistics-store.js';

const newId = () => crypto.randomUUID().replaceAll('-', '');

// Ответ модели как пришёл: текст или JSON; запрос инструмента отдельным полем — следом.
function outputText({ ok, output, toolCalls }) {
  if (!ok) return null;
  const text = typeof output === 'string' ? output : JSON.stringify(output ?? null);
  return toolCalls ? `${text}\n${JSON.stringify(toolCalls)}` : text;
}

function toCall({ request, result, startedAt, durationMs }) {
  const model = modelOrDefault(request.model);
  const tokens = {
    inputTokens: result.usage?.prompt_tokens ?? null,
    outputTokens: result.usage?.completion_tokens ?? null,
  };
  const id = newId();
  return {
    row: {
      id,
      at: startedAt,
      day: utcDay(startedAt),
      kind: request.kind,
      model: model.id,
      outcome: result.ok ? 'ok' : result.reason,
      ...tokens,
      neurons: neuronsOf(tokens, model.neurons),
      durationMs,
    },
    text: { id, kind: request.kind, messages: request.messages, output: outputText(result) },
  };
}

// saveTexts(texts) → есть ли ещё разговор. source: { requestId, sub, conversationId }.
export function createCallRecorder({ namespace, source, saveTexts }) {
  let calls = [];
  return {
    // Обработчик для withModelCallLog.
    add: (call) => calls.push(toCall(call)),
    // wasSaved — разговор был записан: если его уже нет, чат удалили, и связь с человеком не хранится.
    // Сначала строки, потом тексты: удаление пользователя стирает связь после своих чатов, поэтому
    // запись, опоздавшая к нему, всегда увидит, что чата нет (FR-221).
    async flush({ wasSaved = false } = {}) {
      const batch = calls;
      calls = [];
      if (batch.length === 0) return;
      const { requestId, sub = null, conversationId } = source;
      try {
        const statistics = statisticsStub(namespace);
        await statistics.record(
          batch.map(({ row }) => ({ ...row, requestId, sub, conversationId })),
        );
        const isStored = await saveTexts(batch.map(({ text }) => text));
        if (wasSaved && !isStored) await statistics.unlink(batch.map(({ row }) => row.id));
      } catch (error) {
        logEvent('error', 'statistics.record_failed', {
          requestId: source.requestId,
          calls: batch.length,
          errorName: error?.name,
        });
      }
    },
  };
}
