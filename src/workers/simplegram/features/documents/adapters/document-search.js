// Поиск по документам для одного запроса чата (docs/specs/document-answers.md): хранилища, модели
// поиска, журнал и учёт расхода. Тексты вопроса и чанков в журнал не пишутся (FR-262, SEC-09).

import { logEvent } from '../../../../../platform/logger.js';
import { openTokenizer } from '../../../../../platform/tokenizer/open-tokenizer.js';
import { searchDocuments } from '../application/search-documents.js';
import { billedTokens } from '../domain/billed-tokens.js';
import { EMBEDDING_MODEL, embedTexts } from './embedding-model.js';
import { RERANKER_MODEL, rerankTexts } from './reranker-model.js';
import { createSearchStore } from './search-store.js';

// Переранжирование читает вопрос вместе с каждым чанком.
const rerankTokens = (questionTokens, chunks) =>
  billedTokens(chunks.map(({ tokens }) => tokens + questionTokens));

// onCall({ model, startedAt, durationMs, inputTokens | null, outcome }) — учёт вызова модели.
export function openDocumentSearch(env, requestId, onCall) {
  const tokenizer = openTokenizer({ requestId });
  const store = createSearchStore({ db: env.DOCUMENTS, vectors: env.DOCUMENT_VECTORS });

  // Вызов модели поиска с учётом: у этих моделей нет usage, токены считаются до вызова.
  async function measured(model, inputTokens, task) {
    const startedAt = Date.now();
    let outcome = 'error';
    try {
      const result = await task();
      outcome = 'ok';
      return result;
    } finally {
      onCall({
        model,
        startedAt,
        durationMs: Date.now() - startedAt,
        inputTokens: outcome === 'ok' ? inputTokens : null,
        outcome,
      });
    }
  }

  const embed = (query) =>
    measured(EMBEDDING_MODEL, billedTokens([tokenizer.count(query)]), async () => {
      const result = await embedTexts(env.AI, [query]);
      if (!result.ok) throw new Error(result.errorMessage ?? result.outcome);
      return result.vectors[0];
    });
  const rerank = (query, chunks, texts) =>
    measured(RERANKER_MODEL, rerankTokens(tokenizer.count(query), chunks), () =>
      rerankTexts(env.AI, query, texts),
    );

  return async (query) => {
    const startedAt = Date.now();
    const { status, chunks, failures } = await searchDocuments(query, { store, embed, rerank });
    logEvent(failures.length > 0 ? 'warn' : 'info', 'document.search', {
      requestId,
      outcome: status,
      chunks: chunks.length,
      failures,
      durationMs: Date.now() - startedAt,
    });
    return { status, chunks: chunks.map(({ id, text, tokens }) => ({ id, text, tokens })) };
  };
}
