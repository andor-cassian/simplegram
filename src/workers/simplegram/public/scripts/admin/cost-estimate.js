// Оценка наибольшего расхода нейронов на одно сообщение (FR-34, FM-023). Это верхняя граница,
// а не точный расчёт: промпт заполнен до бюджета, ответы — до max_tokens, и перед ответом идёт
// компактинг. Токены считаются как символы / 4 (для английского текста — с запасом).
// Цены Llama 4 Scout в Workers AI — ADR-0004: нейронов за миллион токенов.

export const NEURONS_PER_MILLION = Object.freeze({ input: 24_545, output: 77_273 });
export const DAILY_FREE_NEURONS = 10_000;
const CHARS_PER_TOKEN = 4;

const tokens = (chars) => Math.ceil(chars / CHARS_PER_TOKEN);
const neurons = (inputTokens, outputTokens) =>
  (inputTokens * NEURONS_PER_MILLION.input + outputTokens * NEURONS_PER_MILLION.output) / 1_000_000;

// values — параметры из формы, prompts — тексты промптов из формы.
export function estimateCost(values, prompts) {
  const reply = neurons(tokens(values.promptBudgetChars), values.replyMaxTokens);
  // Компактинг получает инструкцию, сводку и окно — не больше бюджета промпта.
  const compactInput = tokens(values.promptBudgetChars + prompts.compact.length);
  const compaction = neurons(compactInput, values.summaryMaxTokens);
  const perMessage = Math.ceil(reply + compaction);
  return {
    neurons: perMessage,
    messagesPerDay: perMessage > 0 ? Math.floor(DAILY_FREE_NEURONS / perMessage) : 0,
  };
}
