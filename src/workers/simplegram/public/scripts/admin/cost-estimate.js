// Оценка наибольшего расхода нейронов на одно сообщение (FR-34, FR-51, FM-023, NFR-19). Это
// верхняя граница, а не точный расчёт: промпт ответа заполнен до бюджета, ответы — до max_tokens,
// и перед ответом идёт компактинг. Всё в токенах модели: длины промптов считает сервер.
// Цены Llama 4 Scout в Workers AI — ADR-0004: нейронов за миллион токенов.

export const NEURONS_PER_MILLION = Object.freeze({ input: 24_545, output: 77_273 });
export const DAILY_FREE_NEURONS = 10_000;
// max_tokens вызова сводки — длина сводки + 100 (FR-44) + 700 на факты (этап 6, FR-66).
// Блок «Из памяти» входит в бюджет промпта ответа (FR-65), поэтому верхнюю оценку не меняет.
const SUMMARY_MAX_TOKENS_RESERVE = 100 + 700;

const neurons = (inputTokens, outputTokens) =>
  (inputTokens * NEURONS_PER_MILLION.input + outputTokens * NEURONS_PER_MILLION.output) / 1_000_000;

// values — параметры из формы; promptTokens — длины промптов в токенах { system, compact }.
export function estimateCost(values, promptTokens) {
  const reply = neurons(values.promptBudgetTokens, values.replyMaxTokens);
  // Компактинг получает свою инструкцию, сводку и окно — промпт ответа без системного промпта.
  const compactInput =
    Math.max(values.promptBudgetTokens - promptTokens.system, 0) + promptTokens.compact;
  const compaction = neurons(compactInput, values.summaryLengthTokens + SUMMARY_MAX_TOKENS_RESERVE);
  const perMessage = Math.ceil(reply + compaction);
  return {
    neurons: perMessage,
    messagesPerDay: perMessage > 0 ? Math.floor(DAILY_FREE_NEURONS / perMessage) : 0,
  };
}
