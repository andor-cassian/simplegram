// Параметры памяти чата по умолчанию (FR-21, ADR-0005). С этапа 4 они меняются в админке
// (ADR-0006), с этапа 5 — в токенах модели (FR-44, ADR-0007).

export const MEMORY_POLICY = Object.freeze({
  // Весь промпт ответа: системный промпт, сводка, окно, вопрос и подгрузка (FR-18, FR-44).
  promptBudgetTokens: 8000,
  // Порог раннего сжатия, % бюджета: промпт с подгрузкой больше — фолд (FR-82, FR-83, ADR-0010).
  compressAtPercent: 60,
  // Окно: если пары перед новым вопросом занимают больше, выполняется фолд (FR-45).
  windowMaxTokens: 4000,
  // Сколько токенов окна остаётся после фолда (FR-45).
  windowAfterFoldTokens: 1500,
  // Длина сводки; сводку длиннее сервер обрезает по границе токена (FR-48).
  summaryLengthTokens: 500,
  // Длина сообщения посетителя (FR-49); на странице — в символах, «токены × 3».
  maxMessageTokens: 400,
  // Результаты search_history на все поиски сообщения; 0 выключает поиск (FR-110, ADR-0012).
  recallTokens: 500,
  // Сколько раз модель может вызвать инструменты поиска на сообщение; 0 выключает (FR-113). Один:
  // лишний поиск стоит один вызов, а не два (FR-144, ADR-0014).
  historySearches: 1,
  // Найденное в документах на одно сообщение: поиск до ответа и search_documents; 0 выключает
  // (FR-259, ADR-0019).
  documentTokens: 1500,
  // Наибольшая длина ответа вместе с рассуждениями модели — для бюджета токенов (FR-224).
  replyMaxTokens: 400,
  // Блок закреплённых фактов в каждом промпте ответа; 0 выключает блок (FR-93, FR-102, ADR-0011).
  pinnedFactsTokens: 300,
  // Срок хранения разговора после последнего сообщения (NFR-04).
  retentionDays: 7,
  // Сколько последних пар показывает история; хранятся все пары разговора (FR-56, FR-57).
  historyMaxPairs: 100,
});

// Символов на токен для лимита страницы чата (FR-49): страница токены не считает.
export const PAGE_CHARS_PER_TOKEN = 3;

export const pageMessageLength = (policy = MEMORY_POLICY) =>
  policy.maxMessageTokens * PAGE_CHARS_PER_TOKEN;

const DAY_MS = 24 * 60 * 60 * 1000;

export function retentionMs(policy = MEMORY_POLICY) {
  return policy.retentionDays * DAY_MS;
}
