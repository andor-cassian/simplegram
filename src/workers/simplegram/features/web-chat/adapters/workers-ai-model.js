// Адаптер Workers AI: единственное место, где воркер вызывает модель (ADR-0004, ADR-0005).
// Один вызов — один вид: ответ (reply), фолд (fold), компактинг (compact) или извлечение фактов
// (extract, этап 9). Шаг агентного цикла с инструментом (этап 10, ADR-0012) — вид reply со схемой
// AgentStep (withTool) и тайм-аутом не больше остатка срока цикла (timeoutMs). Сообщения собирает
// доменный слой; здесь только параметры вида, схема structured output и тайм-аут.
//
// Функция «спросить модель» передаётся в Durable Object разговора по RPC, поэтому она не бросает
// исключений, а возвращает данные: при RPC теряются классы ошибок и их поля.

import agentStepJsonSchema from '../../../../../contracts/llm/agent-step.schema.json';
import chatReplyJsonSchema from '../../../../../contracts/llm/chat-reply.schema.json';
import conversationSummaryJsonSchema from '../../../../../contracts/llm/conversation-summary.schema.json';
import pinnedFactsJsonSchema from '../../../../../contracts/llm/pinned-facts.schema.json';
import { MODEL_CONFIG } from './model-config.js';

// Поле $schema описывает диалект JSON Schema и модели не нужно.
const withoutDialect = (schema) =>
  Object.fromEntries(Object.entries(schema).filter(([key]) => key !== '$schema'));

const SCHEMA_BY_KIND = Object.freeze({
  reply: withoutDialect(chatReplyJsonSchema),
  fold: withoutDialect(conversationSummaryJsonSchema),
  compact: withoutDialect(conversationSummaryJsonSchema),
  extract: withoutDialect(pinnedFactsJsonSchema),
});

const AGENT_STEP_SCHEMA = withoutDialect(agentStepJsonSchema);

class ModelTimeoutError extends Error {}

function withTimeout(promise, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new ModelTimeoutError()), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export function buildModelInput({ kind, messages, withTool }, config = MODEL_CONFIG) {
  const call = config.call[kind];
  return {
    messages,
    max_tokens: call.maxTokens,
    temperature: call.temperature,
    response_format: {
      type: 'json_schema',
      json_schema: withTool ? AGENT_STEP_SCHEMA : SCHEMA_BY_KIND[kind],
    },
  };
}

// Тайм-аут вызова: вида вызова, но не больше остатка срока цикла (FR-114).
const timeoutOf = (request, config) =>
  Math.min(config.call[request.kind].timeoutMs, request.timeoutMs ?? Infinity);

// tool_calls — запасной путь разбора шага (FR-111): с response_format модель его не заполняет.
const successOf = (result) => ({
  ok: true,
  output: result?.response,
  toolCalls: result?.tool_calls?.length ? result.tool_calls : undefined,
  usage: result?.usage ?? {},
});

// Возвращает функцию «спросить модель»: { kind, messages, withTool?, timeoutMs? } →
//   { ok: true, output, toolCalls?, usage } | { ok: false, reason, errorName?, errorMessage? }.
// reason: error — ошибка Workers AI или исчерпанная квота; timeout; binding_missing.
export function createWorkersAiModel(ai, config = MODEL_CONFIG) {
  return async function askModel(request) {
    if (!ai) return { ok: false, reason: 'binding_missing' };
    try {
      return successOf(
        await withTimeout(
          ai.run(config.model, buildModelInput(request, config)),
          timeoutOf(request, config),
        ),
      );
    } catch (error) {
      if (error instanceof ModelTimeoutError) return { ok: false, reason: 'timeout' };
      return { ok: false, reason: 'error', errorName: error?.name, errorMessage: error?.message };
    }
  };
}
