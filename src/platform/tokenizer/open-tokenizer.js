// Токенизатор для одного запроса (ADR-0007): Llama 4, а если словарь не открылся или подсчёт
// упал — оценка «байты UTF-8 / 1,5» (FR-53, TM-026). Считает время подсчёта для журнала (FR-52).
//
// В Workers часы во время вычислений стоят и идут только после ввода-вывода, поэтому в продакшене
// tokenizeMs и loadMs близки к нулю; процессорное время запроса — в Workers Observability.

import { logEvent } from '../logger.js';
import { createEstimateTokenizer } from './estimate.js';
import { getLlama4Tokenizer } from './llama4.js';

function loadExact(context) {
  try {
    return getLlama4Tokenizer({
      onLoad: (loadMs) => logEvent('info', 'tokenizer.loaded', { ...context, loadMs }),
    });
  } catch (error) {
    logEvent('error', 'tokenizer.fallback', { ...context, reason: 'load', errorName: error?.name });
    return null;
  }
}

// context — поля журнала (requestId). Возвращает { count, truncate, exact, elapsedMs() }:
// exact = false, если хотя бы одно число в запросе — оценка.
export function openTokenizer(context = {}) {
  const estimate = createEstimateTokenizer();
  let active = loadExact(context) ?? estimate;
  let elapsed = 0;

  // Ошибка подсчёта переводит запрос на оценку до конца, событие пишется один раз.
  const guarded = (method) => (text, limit) => {
    const started = performance.now();
    try {
      return active[method](text, limit);
    } catch (error) {
      logEvent('error', 'tokenizer.fallback', {
        ...context,
        reason: 'count',
        errorName: error?.name,
      });
      active = estimate;
      return estimate[method](text, limit);
    } finally {
      elapsed += performance.now() - started;
    }
  };

  return {
    count: guarded('count'),
    truncate: guarded('truncate'),
    get exact() {
      return active !== estimate;
    },
    elapsedMs: () => Math.round(elapsed * 100) / 100,
  };
}
