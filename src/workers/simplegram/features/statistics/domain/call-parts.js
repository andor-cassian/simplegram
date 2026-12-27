// Промпт вызова по частям (FR-218). Сборку промпта ответа описывает conversation-context.js: system,
// факты и сводка в тегах с ответом «Noted.», пары окна, вопрос, затем шаги поиска. Части узнаются по
// месту и по ответу ассистента, а не только по тегу: посетитель тоже может написать тег в сообщении.

import { ACK, CONTEXT_TAG, messageTokens } from '../../web-chat/domain/conversation-context.js';

const SEARCH_REQUEST = '{"action":"search_history"';

const opensWith = (message, tag) =>
  message?.role === 'user' && message.content.startsWith(`<${tag}>`);

// Блок контекста и подтверждение в начале messages или пустой список.
function takeContext(messages, tag) {
  const [block, ack] = messages;
  const isBlock = opensWith(block, tag) && ack?.role === 'assistant' && ack.content === ACK;
  return isBlock ? messages.splice(0, 2) : [];
}

// Шаги поиска в конце: запрос инструмента и результат.
function takeSearch(messages) {
  const steps = [];
  while (messages.length > 2) {
    const [request, result] = messages.slice(-2);
    const isStep =
      request.role === 'assistant' &&
      request.content.startsWith(SEARCH_REQUEST) &&
      opensWith(result, CONTEXT_TAG.searchResults);
    if (!isStep) break;
    steps.unshift(...messages.splice(-2));
  }
  return steps;
}

function replyParts([system, ...rest]) {
  const messages = [...rest];
  const pinnedFacts = takeContext(messages, CONTEXT_TAG.pinned);
  const summary = takeContext(messages, CONTEXT_TAG.summary);
  const search = takeSearch(messages);
  const question = messages.splice(-1);
  return { system: [system], pinnedFacts, summary, window: messages, question, search };
}

// Вызовы сводки и фактов: инструкция и данные в JSON.
const memoryParts = ([system, ...data]) => ({ system: [system], data });

export function callParts({ kind, messages }, countTokens) {
  const parts = kind === 'reply' ? replyParts(messages) : memoryParts(messages);
  return Object.entries(parts)
    .filter(([, list]) => list.length > 0)
    .map(([name, list]) => ({
      name,
      tokens: list.reduce((sum, { content }) => sum + messageTokens(countTokens, content), 0),
      messages: list,
    }));
}
