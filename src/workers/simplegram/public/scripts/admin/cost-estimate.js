// Оценка наибольшего расхода нейронов на одно сообщение (FR-34, FR-51, FM-023, NFR-19). Это
// верхняя граница, а не точный расчёт: промпт ответа заполнен до бюджета, ответы — до max_tokens,
// и перед ответом идёт компактинг, после ответа — извлечение фактов (этап 9, FR-104); с этапа 10 —
// historySearches дополнительных вызовов ответа агентного цикла (FR-123), но вместе не больше
// бюджета токенов сообщения (FR-227). Всё в токенах модели: длины промптов считает сервер.
// Цены Llama 4 Scout в Workers AI — ADR-0004: нейронов за миллион токенов. По ним считаются сжатие и
// факты: память ведёт Llama 4 Scout. Ответ считается по цене показанной модели (FR-156).

// Страница не может читать файлы сервера, поэтому это копия models/llama-4-scout/price.js; совпадение
// проверяет model-prices.test.js.
export const NEURONS_PER_MILLION = Object.freeze({ input: 24_545, output: 77_273 });
// Копия features/web-chat/domain/reply-token-budget.js; совпадение проверяет cost-estimate.test.js.
export const REPLY_TOKENS_PER_MESSAGE = 30_000;
export const DAILY_FREE_NEURONS = 10_000;
// max_tokens вызова сводки — длина сводки + 100 (FR-44); с этапа 9 сводка без фактов (FR-101).
// Результаты поиска входят в бюджет промпта ответа (FR-110), поэтому вход вызова их не увеличивает.
const SUMMARY_MAX_TOKENS_RESERVE = 100;
// max_tokens вызова извлечения фактов (FR-104, MODEL_CONFIG.call.extract).
export const EXTRACT_MAX_TOKENS = 400;

const LLAMA_REPLY = Object.freeze({
  inputNeuronsPerMillion: NEURONS_PER_MILLION.input,
  outputNeuronsPerMillion: NEURONS_PER_MILLION.output,
  reasoningTokens: 0,
});

const neurons = (inputTokens, outputTokens, price = NEURONS_PER_MILLION) =>
  (inputTokens * price.input + outputTokens * price.output) / 1_000_000;

// values — параметры из формы; promptTokens — длины промптов в токенах { system, compact, extract? };
// model — запись списка моделей { inputNeuronsPerMillion, outputNeuronsPerMillion, reasoningTokens }.
export function estimateCost(values, promptTokens, model = LLAMA_REPLY) {
  const price = { input: model.inputNeuronsPerMillion, output: model.outputNeuronsPerMillion };
  // Рассуждения оплачиваются как ответ (FR-152).
  const replyTokens = values.replyMaxTokens + model.reasoningTokens;
  // Каждый шаг цикла — вызов ответа с промптом до бюджета (FR-123). Все вызовы вместе — не больше
  // бюджета сообщения, но один полный вызов есть всегда (FR-227).
  const withinBudget = REPLY_TOKENS_PER_MESSAGE / (values.promptBudgetTokens + replyTokens);
  const calls = Math.min(1 + (values.historySearches ?? 0), Math.max(1, withinBudget));
  const reply = neurons(values.promptBudgetTokens, replyTokens, price) * calls;
  // Компактинг получает свою инструкцию, сводку и окно — промпт ответа без системного промпта.
  const compactInput =
    Math.max(values.promptBudgetTokens - promptTokens.system, 0) + promptTokens.compact;
  const compaction = neurons(compactInput, values.summaryLengthTokens + SUMMARY_MAX_TOKENS_RESERVE);
  // Извлечение: промпт извлечения, факты по бюджету, наибольшее сообщение и наибольший ответ (FR-104).
  const extractInput =
    (promptTokens.extract ?? 0) +
    (values.pinnedFactsTokens ?? 0) +
    values.maxMessageTokens +
    values.replyMaxTokens;
  const extraction =
    promptTokens.extract === undefined ? 0 : neurons(extractInput, EXTRACT_MAX_TOKENS);
  const perMessage = Math.ceil(reply + compaction + extraction);
  return {
    neurons: perMessage,
    messagesPerDay: perMessage > 0 ? Math.floor(DAILY_FREE_NEURONS / perMessage) : 0,
  };
}
