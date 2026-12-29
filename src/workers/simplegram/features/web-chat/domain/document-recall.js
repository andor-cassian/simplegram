// Найденное в документах для промпта (docs/specs/document-answers.md, FR-255, FR-259, FR-261). Чистые
// функции. Чанк уже начинается с названий документа и раздела (FR-243).

import { CONTEXT_TAG, contextTokens, tagged } from './conversation-context.js';

export const DOCUMENTS_RESULT = Object.freeze({
  noMatches: 'No matches in the documents.',
});

// Доля поиска до ответа, пока у модели есть свой поиск: остальное — для search_documents.
const FIRST_SEARCH_SHARE = 2 / 3;

export const documentsContent = (chunks, emptyText = DOCUMENTS_RESULT.noMatches) =>
  tagged(
    CONTEXT_TAG.documents,
    chunks.length > 0 ? chunks.map(({ text }) => text).join('\n\n---\n\n') : emptyText,
  );

// Чанки, найденные до ответа, в пределах бюджета вместе с обёрткой: { chunks, content, tokens }.
// Чанк входит целиком или никак. Без подходящих чанков блока нет.
export function selectDocuments(found, limit, count) {
  const chunks = [];
  let block = { content: '', tokens: 0 };
  for (const chunk of found) {
    const content = documentsContent([...chunks, chunk]);
    const tokens = contextTokens(count, content);
    if (tokens > limit) continue;
    chunks.push(chunk);
    block = { content, tokens };
  }
  return { chunks, ...block };
}

export const firstSearchLimit = (documentTokens, hasTool) =>
  hasTool ? Math.floor(documentTokens * FIRST_SEARCH_SHARE) : documentTokens;

// Имя или обозначение: слово с большой буквы не в начале предложения или слово с цифрой (MC80A).
const NAME =
  /(?<![.!?]\s*|^\s*)(?<![\p{L}\p{N}])(?!I\b)\p{Lu}[\p{L}\p{N}]+|\p{L}+\p{N}|\p{N}+\p{L}/u;
// С большой буквы, но не имена: пометки источника, класс гипердвигателя, единицы и летосчисление.
const NOT_NAMES = /\b(?:canon|legends|class|MGLT|SBD|RU|DPF|KTU|BBY|ABY)\b/giu;
const hasName = (text) => NAME.test(text.replace(NOT_NAMES, ''));
const MARKS = /\s*\((?:canon|legends)\)/giu;

// Дальше этого числа пар вопрос, скорее всего, уже о другом.
const FOLLOW_UP_PAIRS = 3;
// Длинный ответ увёл бы поиск от самого вопроса (FR-283).
const REPLY_CHARACTERS = 300;

function replyStart(reply) {
  const text = reply.replace(MARKS, '').trim();
  if (text.length <= REPLY_CHARACTERS) return text;
  const start = text.slice(0, REPLY_CHARACTERS + 1);
  return start.replace(/\s+\S*$/u, '').slice(0, REPLY_CHARACTERS);
}

// Текст для поиска до ответа. Уточнение «And its crew?» не называет, о ком речь, поэтому ищется вместе с
// ближайшей парой «вопрос и ответ чата», где имя есть: корабль мог назвать только чат (FM-102, ADR-0020).
export function searchText(question, window) {
  if (hasName(question) || window.length === 0) return question;
  const pairs = window
    .slice(-FOLLOW_UP_PAIRS)
    .map(({ text, reply }) => `${text} ${replyStart(reply)}`);
  return `${pairs.findLast(hasName) ?? pairs.at(-1)} ${question}`;
}
