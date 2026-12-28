// Учёт вызовов модели (FR-209, FR-212). Вызовы собираются во время работы и записываются после неё:
// тексты — в хранилище своего разговора, числа — в объект статистики. Сбой учёта — только в журнал.

import { logEvent } from '../../../../../platform/logger.js';
import { modelOrDefault } from '../../web-chat/adapters/models/all-models/model-list.js';
import { neuronsOf, utcDay } from '../domain/call-record.js';
import { statisticsStub } from './statistics-store.js';

const newId = () => crypto.randomUUID().replaceAll('-', '');

// Ответ модели как пришёл: текст или JSON, затем запрос инструмента, если он есть.
function outputText({ ok, output, toolCalls }) {
  if (!ok) return null;
  const text = typeof output === 'string' ? output : JSON.stringify(output ?? null);
  if (!toolCalls) return text;
  return [output && text, JSON.stringify(toolCalls)].filter(Boolean).join('\n');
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
    text: {
      id,
      kind: request.kind,
      messages: request.messages,
      tools: request.tools,
      output: outputText(result),
    },
  };
}

// Вызов модели поиска по документам (FR-262): текста у строки нет, найденное видно в вызове ответа.
function toSearchCall({ model, startedAt, durationMs, inputTokens, outcome }) {
  const tokens = { inputTokens, outputTokens: inputTokens === null ? null : 0 };
  return {
    row: {
      id: newId(),
      at: startedAt,
      day: utcDay(startedAt),
      kind: 'search',
      model: model.id,
      outcome,
      ...tokens,
      neurons: neuronsOf(tokens, model.neurons),
      durationMs,
    },
  };
}

// saveTexts(texts) → есть ли ещё разговор. source: { requestId, sub, conversationId }.
export function createCallRecorder({ namespace, source, saveTexts }) {
  let calls = [];
  return {
    // Обработчик для withModelCallLog.
    add: (call) => calls.push(toCall(call)),
    // Обработчик для поиска по документам.
    addSearch: (call) => calls.push(toSearchCall(call)),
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
        const isStored = await saveTexts(batch.flatMap(({ text }) => text ?? []));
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
