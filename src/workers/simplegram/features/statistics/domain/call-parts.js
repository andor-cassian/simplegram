// Промпт вызова по частям (FR-218). Сборку промпта ответа описывает conversation-context.js: system,
// факты и сводка в тегах с ответом «Noted.», пары окна, вопрос, затем шаги поиска. Части узнаются по
// месту и по ответу ассистента, а не только по тегу: посетитель тоже может написать тег в сообщении.

import {
  ACK,
  CONTEXT_TAG,
  messageText,
  messageTokens,
} from '../../web-chat/domain/conversation-context.js';

// Запрос поиска до ADR-0018: такие вызовы ещё лежат в чатах.
const OLD_SEARCH_REQUEST = '{"action":"search_history"';

const opensWith = (message, tag) =>
  message?.role === 'user' && message.content.startsWith(`<${tag}>`);

// Блок контекста и подтверждение, которые начинаются с места start, или пустой список.
function takeContext(messages, tag, start = 0) {
  const [block, ack] = messages.slice(start);
  const isBlock = opensWith(block, tag) && ack?.role === 'assistant' && ack.content === ACK;
  return isBlock ? messages.splice(start, 2) : [];
}

const isToolStep = ([request, result]) =>
  (Boolean(request.tool_calls) && result.role === 'tool') ||
  (request.role === 'assistant' &&
    request.content.startsWith(OLD_SEARCH_REQUEST) &&
    opensWith(result, CONTEXT_TAG.searchResults));

// Шаги поиска в конце: запрос инструмента и результат.
function takeSearch(messages) {
  const steps = [];
  while (messages.length > 2 && isToolStep(messages.slice(-2))) {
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
  const documents = takeContext(messages, CONTEXT_TAG.documents, Math.max(0, messages.length - 2));
  return {
    system: [system],
    pinnedFacts,
    summary,
    window: messages,
    documents,
    question,
    search,
  };
}

// Вызовы сводки и фактов: инструкция и данные в JSON.
const memoryParts = ([system, ...data]) => ({ system: [system], data });

// Инструменты модель получает отдельным полем запроса; здесь они показаны как часть промпта.
function toolsPart(tools, countTokens) {
  const content = JSON.stringify(tools, null, 2);
  return {
    name: 'tools',
    tokens: countTokens(JSON.stringify(tools)),
    messages: [{ role: 'system', content }],
  };
}

export function callParts({ kind, messages, tools }, countTokens) {
  const parts = kind === 'reply' ? replyParts(messages) : memoryParts(messages);
  const shown = Object.entries(parts)
    .filter(([, list]) => list.length > 0)
    .map(([name, list]) => ({
      name,
      tokens: list.reduce((sum, message) => sum + messageTokens(countTokens, message), 0),
      messages: list.map((message) => ({ role: message.role, content: messageText(message) })),
    }));
  if (tools) shown.splice(1, 0, toolsPart(tools, countTokens));
  return shown;
}
