// Сборка контекста для модели и выбор шага памяти (FR-10, FR-17, FR-18, ADR-0005, ADR-0007).
// Чистые функции без ввода-вывода: текст промптов и подсчёт токенов приходят параметрами,
// модель здесь не вызывается.
//
// Формат промпта ответа (AI-09, AI-10, этап 9 — FR-90, FR-91, ADR-0011): единственное сообщение
// system — системный промпт; затем блоки контекста — закреплённые факты и сводка —
// каждый сообщением user в своём теге и ответом assistant «Noted.»; пары окна — сообщениями user
// и assistant; новый вопрос последним. Пустой блок пропускается вместе со своим «Noted.».
// Перед вопросом — найденное в документах, тоже с «Noted.» (FR-255).
// Ответ ассистента передаётся в той форме, которой ждём от шага: {"reply": …} без инструментов и
// обычный текст с ними (FR-176, ADR-0018) — иначе модель повторяет чужой формат.
// Этап 10 (ADR-0012): блока «Из памяти» нет — результаты инструментов добавляет агентный цикл.
//
// Длины — в токенах модели (FR-43): содержимое сообщения + накладная на сообщение; у промпта ещё
// накладная на начало. Пара окна хранит свою длину в токенах (FR-46), её не нужно считать заново.

import { MEMORY_POLICY } from './memory-policy.js';

export const MEMORY_STEP = Object.freeze({ reply: 'reply', fold: 'fold', compact: 'compact' });

// Служебные токены шаблона чата Llama 4 (FR-43): у сообщения — заголовок роли и конец сообщения
// (<|header_start|>роль<|header_end|>, "\n\n", <|eot|>); у промпта — <|begin_of_text|> и заголовок
// ответа ассистента. Уточняются по журналу: promptTokens против inputTokens (NFR-17, FM-025).
export const TOKEN_OVERHEAD = Object.freeze({ message: 5, prompt: 5 });

// Ответ assistant на блок контекста (FR-90): по-английски, как все ответы чата.
export const ACK = 'Noted.';

export const CONTEXT_TAG = Object.freeze({
  pinned: 'pinned_facts',
  summary: 'conversation_summary',
  documents: 'documents',
  searchResults: 'search_results',
});

// Запас на теги блока, перенос строк, экранирование и текст «Noted.» (без накладных сообщений).
export const CONTEXT_WRAPPER_TOKENS = 20;

// Закрывающий тег внутри текста экранируется, чтобы содержимое не закрыло блок (FR-91, FM-060).
const CLOSING_TAG = new RegExp(`</(${Object.values(CONTEXT_TAG).join('|')})`, 'giu');
export const escapeTags = (text) => text.replace(CLOSING_TAG, '<\\/$1');

// Блок контекста в теге: это не XML — разметку читает только модель.
export const tagged = (tag, text) => `<${tag}>\n${escapeTags(text)}\n</${tag}>`;

const summaryContent = (summary) => tagged(CONTEXT_TAG.summary, summary);
const replyContent = (reply) => JSON.stringify({ reply });
const toPlainReply = (content) => (content === ACK ? content : JSON.parse(content).reply);

const contextMessages = (content) =>
  content
    ? [
        { role: 'user', content },
        { role: 'assistant', content: ACK },
      ]
    : [];

const pairMessages = ({ text, reply }) => [
  { role: 'user', content: text },
  { role: 'assistant', content: replyContent(reply) },
];

// Сообщения для ответа модели на новый вопрос. pinned и documents — готовые блоки в тегах или ''.
export function buildReplyMessages({
  systemPrompt,
  pinned,
  summary,
  window,
  documents = '',
  question,
}) {
  return [
    { role: 'system', content: systemPrompt },
    ...contextMessages(pinned),
    ...contextMessages(summary ? summaryContent(summary) : ''),
    ...window.flatMap(pairMessages),
    ...contextMessages(documents),
    { role: 'user', content: question },
  ];
}

// Прежние ответы обычным текстом — для шага с инструментами (FR-176). messages — из buildReplyMessages.
export const withPlainReplies = (messages) =>
  messages.map((message) =>
    message.role === 'assistant' ? { ...message, content: toPlainReply(message.content) } : message,
  );

// Текст сообщения для подсчёта токенов: у вызова инструмента содержимое — имя и аргументы.
export const messageText = ({ content, tool_calls: calls }) =>
  calls ? calls.map((call) => JSON.stringify(call.function)).join('\n') : content;

// Токены готового промпта по его сообщениям с теми же накладными (FR-43). С оценкой
// «байты / 1,5» вместо токенизатора — грубая оценка промпта ответа для сравнения (FR-73).
export const messagesTokens = (countTokens, messages) =>
  messages.reduce(
    (total, message) => total + messageTokens(countTokens, message),
    TOKEN_OVERHEAD.prompt,
  );

// Токены описаний инструментов: их JSON и текст, которым шаблон Llama 4 его окружает (измерено по usage).
const TOOLS_TEMPLATE_TOKENS = 84;
export const definitionsTokens = (countTokens, definitions) =>
  definitions.length > 0 ? countTokens(JSON.stringify(definitions)) + TOOLS_TEMPLATE_TOKENS : 0;

// Токены одного сообщения промпта или его текста; countTokens — подсчёт токенов текста.
export const messageTokens = (countTokens, message) =>
  countTokens(typeof message === 'string' ? message : messageText(message)) +
  TOKEN_OVERHEAD.message;

// Токены пары окна с ответом в JSON (FR-46): на шаге с инструментами обёртку вычитает
// withPlainReplyTokens.
export const pairTokens = (countTokens, { text, reply }) =>
  messageTokens(countTokens, text) + messageTokens(countTokens, replyContent(reply));

// Окно с длинами пар на шаге с инструментами: ответы без обёртки JSON (FR-176).
export function withPlainReplyTokens(countTokens, window) {
  const wrapper = countTokens(replyContent('a')) - countTokens('a');
  return window.map((pair) => ({ ...pair, tokens: pair.tokens - wrapper }));
}

// Токены блока контекста вместе с ответом «Noted.»; пустой блок в промпт не попадает.
export const contextTokens = (countTokens, content) =>
  content ? messageTokens(countTokens, content) + messageTokens(countTokens, ACK) : 0;

// Токены сводки в промпте: блок в теге и «Noted.».
export const summaryTokens = (countTokens, summary) =>
  summary ? contextTokens(countTokens, summaryContent(summary)) : 0;

export const windowTokens = (window) => window.reduce((total, { tokens }) => total + tokens, 0);

// Токены промпта ответа из уже посчитанных частей: { systemTokens, pinnedTokens?, summaryTokens,
// window: [{ tokens }], documentsTokens?, questionTokens, recallTokens? } — по messageTokens и
// contextTokens. recallTokens — место под результаты инструментов (FR-110).
export function replyPromptTokens(parts) {
  return (
    TOKEN_OVERHEAD.prompt +
    parts.systemTokens +
    (parts.pinnedTokens ?? 0) +
    parts.summaryTokens +
    windowTokens(parts.window) +
    (parts.documentsTokens ?? 0) +
    parts.questionTokens +
    (parts.recallTokens ?? 0)
  );
}

// Наибольший размер блока сводки в промпте после фолда или компактинга: сводка, теги и «Noted.».
export const summaryReserveTokens = (policy = MEMORY_POLICY) =>
  policy.summaryLengthTokens + CONTEXT_WRAPPER_TOKENS + 2 * TOKEN_OVERHEAD.message;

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

export const MEMORY_TRIGGER = Object.freeze({
  threshold: 'threshold',
  window: 'window',
  budget: 'budget',
});

// Причина фолда: порог раннего сжатия важнее бюджета окна; null — сжимать не нужно.
function foldTrigger(parts, withRecall, policy) {
  const threshold = (policy.promptBudgetTokens * (policy.compressAtPercent ?? 100)) / 100;
  if (withRecall > threshold) return MEMORY_TRIGGER.threshold;
  if (windowTokens(parts.window) > policy.windowMaxTokens) return MEMORY_TRIGGER.window;
  return null;
}

// Помещается ли промпт после фолда со сводкой наибольшей длины в бюджет.
function foldFits(parts, index, policy) {
  const folded = {
    ...parts,
    recallTokens: 0,
    summaryTokens: summaryReserveTokens(policy),
    window: parts.window.slice(index),
  };
  return replyPromptTokens(folded) <= policy.promptBudgetTokens;
}

// Выбор шага памяти (FR-18, FR-45, FR-83, ADR-0010). Блок фактов входит по фактическому размеру
// (pinnedTokens, FR-94). parts — как у replyPromptTokens, плюс
// recallReserveTokens — бюджет результатов search_history (0, если поиск выключен): результаты
// добавляются после сжатия, поэтому в пороге считаются по наибольшему размеру (FR-110).
// Бюджет проверяется раньше окна и порога, на сообщение не больше одного шага сжатия. Компактинг —
// как раньше, без подгрузки: она занимает только остаток бюджета (FR-65). Фолд — если промпт с
// подгрузкой больше порога compressAtPercent или окно больше своего бюджета, и только если фолд
// убирает хотя бы одну пару; если даже промпт после фолда со сводкой наибольшей длины не помещается
// в бюджет — компактинг. Возвращает { step, trigger?, fillPercent } — для журнала (FR-87).
export function memoryDecision(parts, policy = MEMORY_POLICY) {
  const prompt = replyPromptTokens({ ...parts, recallTokens: 0 });
  const withRecall = prompt + (parts.recallReserveTokens ?? 0);
  const fillPercent = Math.round((withRecall / policy.promptBudgetTokens) * 100);
  const reply = { step: MEMORY_STEP.reply, fillPercent };
  const compact = { step: MEMORY_STEP.compact, trigger: MEMORY_TRIGGER.budget, fillPercent };
  if (parts.window.length === 0) return reply;
  if (prompt > policy.promptBudgetTokens) return compact;
  const trigger = foldTrigger(parts, withRecall, policy);
  const index = trigger ? foldSplitIndex(parts.window, policy) : 0;
  if (index === 0) return reply;
  return foldFits(parts, index, policy)
    ? { step: MEMORY_STEP.fold, trigger, fillPercent }
    : compact;
}

export const chooseMemoryStep = (parts, policy = MEMORY_POLICY) =>
  memoryDecision(parts, policy).step;

// Пары, которые входят в промпт ответа (FR-129): самые новые, пока промпт вместе с местом под
// результаты поиска (recallTokens) не больше бюджета. Остальные ждут сжатия в хранилище.
export function newestFittingPairs(parts, policy = MEMORY_POLICY) {
  let left = policy.promptBudgetTokens - replyPromptTokens({ ...parts, window: [] });
  let start = parts.window.length;
  while (start > 0 && parts.window[start - 1].tokens <= left) {
    start -= 1;
    left -= parts.window[start].tokens;
  }
  return parts.window.slice(start);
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
// pinnedFacts — тексты блока фактов: сводка их не пересказывает (FR-101).
export function buildSummaryMessages({ summaryPrompt, previousSummary, pairs, pinnedFacts = [] }) {
  const data = {
    previous_summary: previousSummary ?? '',
    conversation: pairs.map(({ text, reply }) => ({ visitor: text, assistant: reply })),
    pinned_facts: pinnedFacts,
  };
  return [
    { role: 'system', content: summaryPrompt },
    { role: 'user', content: JSON.stringify(data) },
  ];
}
