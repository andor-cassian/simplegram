// Сборка контекста для модели и выбор шага памяти (FR-10, FR-17, FR-18, ADR-0005, ADR-0007).
// Чистые функции без ввода-вывода: текст промптов и подсчёт токенов приходят параметрами,
// модель здесь не вызывается.
//
// Формат промпта ответа (AI-09, AI-10): неизменный системный промпт первым; сводка — отдельным
// сообщением system в виде JSON-данных; блок «Из памяти» (этап 6, FR-63) — сообщением system после
// сводки; пары окна — сообщениями user и assistant; новый вопрос последним.
// Ответ ассистента передаётся тем же JSON {"reply": …}, что модель вернула, чтобы не сбивать формат.
//
// Длины — в токенах модели (FR-43): содержимое сообщения + накладная на сообщение; у промпта ещё
// накладная на начало. Пара окна хранит свою длину в токенах (FR-46), её не нужно считать заново.

import { MEMORY_POLICY } from './memory-policy.js';

export const MEMORY_STEP = Object.freeze({ reply: 'reply', fold: 'fold', compact: 'compact' });

// Служебные токены шаблона чата Llama 4 (FR-43): у сообщения — заголовок роли и конец сообщения
// (<|header_start|>роль<|header_end|>, "\n\n", <|eot|>); у промпта — <|begin_of_text|> и заголовок
// ответа ассистента. Уточняются по журналу: promptTokens против inputTokens (NFR-17, FM-025).
export const TOKEN_OVERHEAD = Object.freeze({ message: 5, prompt: 5 });

// Запас на JSON-обёртку сводки в промпте: {"conversation_summary":"…"} и экранирование.
const SUMMARY_WRAPPER_TOKENS = 20;

const summaryContent = (summary) => JSON.stringify({ conversation_summary: summary });
const replyContent = (reply) => JSON.stringify({ reply });

const pairMessages = ({ text, reply }) => [
  { role: 'user', content: text },
  { role: 'assistant', content: replyContent(reply) },
];

// Сообщения для ответа модели на новый вопрос.
export function buildReplyMessages({ systemPrompt, summary, recall, window, question }) {
  return [
    { role: 'system', content: systemPrompt },
    ...(summary ? [{ role: 'system', content: summaryContent(summary) }] : []),
    ...(recall ? [{ role: 'system', content: recall }] : []),
    ...window.flatMap(pairMessages),
    { role: 'user', content: question },
  ];
}

// Токены готового промпта по его сообщениям с теми же накладными (FR-43). С оценкой
// «байты / 1,5» вместо токенизатора — грубая оценка промпта ответа для сравнения (FR-73).
export const messagesTokens = (countTokens, messages) =>
  messages.reduce(
    (total, { content }) => total + countTokens(content) + TOKEN_OVERHEAD.message,
    TOKEN_OVERHEAD.prompt,
  );

// Токены одного сообщения промпта; countTokens — подсчёт токенов текста.
export const messageTokens = (countTokens, content) =>
  countTokens(content) + TOKEN_OVERHEAD.message;

// Токены пары окна в том виде, в каком она попадает в промпт (FR-46).
export const pairTokens = (countTokens, { text, reply }) =>
  messageTokens(countTokens, text) + messageTokens(countTokens, replyContent(reply));

// Токены сообщения сводки в промпте; пустая сводка в промпт не попадает.
export const summaryTokens = (countTokens, summary) =>
  summary ? messageTokens(countTokens, summaryContent(summary)) : 0;

export const windowTokens = (window) => window.reduce((total, { tokens }) => total + tokens, 0);

// Токены промпта ответа из уже посчитанных частей:
// { systemTokens, summaryTokens, window: [{ tokens }], questionTokens, recallTokens? } — по messageTokens.
export function replyPromptTokens(parts) {
  return (
    TOKEN_OVERHEAD.prompt +
    parts.systemTokens +
    parts.summaryTokens +
    windowTokens(parts.window) +
    parts.questionTokens +
    (parts.recallTokens ?? 0)
  );
}

// Наибольшая длина сообщения сводки в промпте после фолда или компактинга.
export const summaryReserveTokens = (policy = MEMORY_POLICY) =>
  policy.summaryLengthTokens + SUMMARY_WRAPPER_TOKENS + TOKEN_OVERHEAD.message;

// Сколько старших пар уходит в сводку при фолде (FR-45): по одной, пока окно больше «окна после
// фолда»; самая новая пара остаётся всегда. Если окно в админке уменьшили, лишние пары
// сворачиваются за один фолд (FR-37, FM-018).
function foldSplitIndex(window, policy) {
  let remaining = windowTokens(window);
  let index = 0;
  while (index < window.length - 1 && remaining > policy.windowAfterFoldTokens) {
    remaining -= window[index].tokens;
    index += 1;
  }
  return index;
}

// Бюджет проверяется раньше окна, поэтому на сообщение не больше одного шага сжатия (FR-18, FR-45).
// parts — как у replyPromptTokens. Фолд выполняется, только если убирает хотя бы одну пару; если
// даже промпт после фолда со сводкой наибольшей длины не помещается в бюджет — компактинг.
export function chooseMemoryStep(parts, policy = MEMORY_POLICY) {
  const overBudget = (tokens) => tokens > policy.promptBudgetTokens;
  const { window } = parts;
  if (window.length === 0) return MEMORY_STEP.reply;
  if (overBudget(replyPromptTokens(parts))) return MEMORY_STEP.compact;
  if (windowTokens(window) <= policy.windowMaxTokens) return MEMORY_STEP.reply;
  const index = foldSplitIndex(window, policy);
  if (index === 0) return MEMORY_STEP.reply;
  const folded = {
    ...parts,
    summaryTokens: summaryReserveTokens(policy),
    window: window.slice(index),
  };
  return overBudget(replyPromptTokens(folded)) ? MEMORY_STEP.compact : MEMORY_STEP.fold;
}

// Какие пары уходят в сводку и какие остаются в окне.
export function splitForStep(step, window, policy = MEMORY_POLICY) {
  if (step === MEMORY_STEP.compact) return { toSummarize: window, kept: [] };
  if (step === MEMORY_STEP.fold) {
    const index = foldSplitIndex(window, policy);
    return { toSummarize: window.slice(0, index), kept: window.slice(index) };
  }
  return { toSummarize: [], kept: window };
}

// Сообщения для фолда или компактинга: инструкция — системным промптом, переписка — данными
// в JSON отдельным сообщением user (AI-10), без склейки текста промпта в коде (AI-03).
export function buildSummaryMessages({ summaryPrompt, previousSummary, pairs }) {
  const data = {
    previous_summary: previousSummary ?? '',
    conversation: pairs.map(({ text, reply }) => ({ visitor: text, assistant: reply })),
  };
  return [
    { role: 'system', content: summaryPrompt },
    { role: 'user', content: JSON.stringify(data) },
  ];
}
