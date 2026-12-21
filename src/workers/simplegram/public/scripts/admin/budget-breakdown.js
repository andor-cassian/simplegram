// Распределение бюджета промпта по частям и частота сводки (FR-85, FR-86, ADR-0010). Чистые функции
// по значениям формы; системный промпт — в токенах, как его посчитал сервер при последнем сохранении.
// Слагаемые — те же, что в правилах сервера FR-50 и FR-84 (settings-rules.js, FM-049). Блок
// закреплённых фактов (этап 9) показывается отдельно: он входит в правило FR-84, но не в FR-50 (FR-94).

// Запас бюджета на служебные токены — BUDGET_RESERVE_TOKENS сервера.
export const RESERVE_TOKENS = 100;
// Пара для оценки частоты сводки: вопрос и ответ средней длины (FR-86).
export const TYPICAL_PAIR_TOKENS = 300;

// { parts: { system, summary, recall, window, message, reserve }, total, budget, threshold?, pinned? }.
// threshold — { percent, tokens }, если сервер прислал порог (контракт 3.3.0); pinned — бюджет
// блока фактов, если сервер его прислал (контракт 3.4.0).
export function budgetBreakdown(values, systemTokens) {
  const parts = {
    system: systemTokens,
    summary: values.summaryLengthTokens,
    recall: values.recallTokens ?? 0,
    window: values.windowMaxTokens,
    message: values.maxMessageTokens,
    reserve: RESERVE_TOKENS,
  };
  const total = Object.values(parts).reduce((sum, tokens) => sum + tokens, 0);
  const result = { parts, total, budget: values.promptBudgetTokens };
  if (values.pinnedFactsTokens !== undefined) result.pinned = values.pinnedFactsTokens;
  if (values.compressAtPercent === undefined) return result;
  const tokens = Math.floor((values.promptBudgetTokens * values.compressAtPercent) / 100);
  return { ...result, threshold: { percent: values.compressAtPercent, tokens } };
}

// Примерно через сколько сообщений фолд при парах по 300 токенов: место под порогом после фолда,
// делённое на пару, не меньше 1. null — порога нет.
export function foldEveryMessages(values, systemTokens) {
  const { threshold } = budgetBreakdown(values, systemTokens);
  if (!threshold) return null;
  const afterFold =
    systemTokens +
    values.summaryLengthTokens +
    (values.recallTokens ?? 0) +
    values.windowAfterFoldTokens +
    values.maxMessageTokens +
    (values.pinnedFactsTokens ?? 0);
  return Math.max(1, Math.floor((threshold.tokens - afterFold) / TYPICAL_PAIR_TOKENS));
}
