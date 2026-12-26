// Адаптер Workers AI: единственное место, где воркер вызывает модель (ADR-0004, ADR-0005).
// Один вызов — один вид: ответ (reply), фолд (fold), компактинг (compact) или извлечение фактов
// (extract, этап 9). Шаг агентного цикла с инструментом (этап 10, ADR-0012) — вид reply со схемой
// AgentStep (withTool) и тайм-аутом не больше остатка срока цикла (timeoutMs). Сообщения собирает
// доменный слой; здесь только параметры вида, схема structured output и тайм-аут.
//
// Функция «спросить модель» передаётся в Durable Object разговора по RPC, поэтому она не бросает
// исключений, а возвращает данные: при RPC теряются классы ошибок и их поля.
//
// Модель ответа выбирается по имени request.model (ADR-0015); память ведёт модель по умолчанию.

import { MODEL_CONFIG } from './model-config.js';
import { modelOrDefault } from './models/all-models/model-list.js';

// Параметры ответа свои у каждой модели (FR-159); без настроек модели — общие для вида вызова.
const callOf = ({ kind, model }, config) =>
  (kind === 'reply' && config.replyCalls?.[model]) || config.call[kind];

class ModelTimeoutError extends Error {}

function withTimeout(promise, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new ModelTimeoutError()), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export const buildModelInput = (request, config = MODEL_CONFIG) =>
  modelOrDefault(request.model).buildInput(request, callOf(request, config));

// Тайм-аут вызова: вида вызова, но не больше остатка срока цикла (FR-114).
const timeoutOf = (request, config) =>
  Math.min(callOf(request, config).timeoutMs, request.timeoutMs ?? Infinity);

// Один вид результата для всех моделей (FR-151): формат ответа знает только файл модели.
function successOf(model, result) {
  const { output, toolCalls, usage } = model.readResult(result);
  return {
    ok: true,
    output,
    toolCalls: toolCalls?.length ? toolCalls : undefined,
    usage: usage ?? {},
  };
}

// Возвращает функцию «спросить модель»: { kind, messages, model?, withTool?, timeoutMs? } →
//   { ok: true, output, toolCalls?, usage } | { ok: false, reason, errorName?, errorMessage? }.
// reason: error — ошибка Workers AI или исчерпанная квота; timeout; binding_missing.
export function createWorkersAiModel(ai, config = MODEL_CONFIG) {
  return async function askModel(request) {
    if (!ai) return { ok: false, reason: 'binding_missing' };
    const model = modelOrDefault(request.model);
    try {
      return successOf(
        model,
        await withTimeout(
          ai.run(model.address, buildModelInput(request, config)),
          timeoutOf(request, config),
        ),
      );
    } catch (error) {
      if (error instanceof ModelTimeoutError) return { ok: false, reason: 'timeout' };
      return { ok: false, reason: 'error', errorName: error?.name, errorMessage: error?.message };
    }
  };
}
