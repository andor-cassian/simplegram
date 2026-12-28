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
