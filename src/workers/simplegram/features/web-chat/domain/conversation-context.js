// Сборка контекста для модели и выбор шага памяти (FR-10, FR-17, FR-18, ADR-0005).
// Чистые функции без ввода-вывода: текст промптов приходит параметрами, модель здесь не вызывается.
//
// Формат промпта ответа (AI-09, AI-10): неизменный системный промпт первым; сводка — отдельным
// сообщением system в виде JSON-данных; пары окна — сообщениями user и assistant; новый вопрос последним.
// Ответ ассистента передаётся тем же JSON {"reply": …}, что модель вернула, чтобы не сбивать формат.

import { MEMORY_POLICY } from './memory-policy.js';

export const MEMORY_STEP = Object.freeze({ reply: 'reply', fold: 'fold', compact: 'compact' });

const summaryMessage = (summary) => ({
  role: 'system',
  content: JSON.stringify({ conversation_summary: summary }),
});

const pairMessages = ({ text, reply }) => [
  { role: 'user', content: text },
  { role: 'assistant', content: JSON.stringify({ reply }) },
];

// Сообщения для ответа модели на новый вопрос.
export function buildReplyMessages({ systemPrompt, summary, window, question }) {
  return [
    { role: 'system', content: systemPrompt },
    ...(summary ? [summaryMessage(summary)] : []),
    ...window.flatMap(pairMessages),
    { role: 'user', content: question },
  ];
}

// Длина промпта в символах — так считается бюджет FR-18; фактические токены пишутся в журнал.
export function promptLength(messages) {
  return messages.reduce((total, { content }) => total + content.length, 0);
}

// Бюджет проверяется раньше окна, поэтому на сообщение не больше одного шага сжатия (FR-18).
// foldedPromptLength — длина промпта после фолда в худшем случае (сводка максимальной длины):
// если и она не помещается в бюджет, вместо фолда выполняется компактинг.
export function chooseMemoryStep(
  { replyPromptLength, windowSize, foldedPromptLength = 0 },
  policy = MEMORY_POLICY,
) {
  const overBudget = (length) => length > policy.promptBudgetChars;
  if (windowSize === 0) return MEMORY_STEP.reply;
  if (overBudget(replyPromptLength)) return MEMORY_STEP.compact;
  if (windowSize < policy.windowMaxPairs) return MEMORY_STEP.reply;
  return overBudget(foldedPromptLength) ? MEMORY_STEP.compact : MEMORY_STEP.fold;
}

// Промпт ответа после фолда в худшем случае — для chooseMemoryStep.
export function worstCaseFoldedPrompt({ systemPrompt, window, question }, policy = MEMORY_POLICY) {
  return buildReplyMessages({
    systemPrompt,
    summary: 'x'.repeat(policy.summaryMaxChars),
    window: window.slice(policy.foldPairs),
    question,
  });
}

// Какие пары уходят в сводку и какие остаются в окне.
export function splitForStep(step, window, policy = MEMORY_POLICY) {
  if (step === MEMORY_STEP.compact) return { toSummarize: window, kept: [] };
  if (step === MEMORY_STEP.fold) {
    return { toSummarize: window.slice(0, policy.foldPairs), kept: window.slice(policy.foldPairs) };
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
