// Гибридный поиск по документам (docs/specs/document-answers.md, FR-249…FR-254, ADR-0019): по смыслу
// и по словам одновременно, объединение списков и оценка чанков моделью. Сбой одного шага не
// останавливает поиск: остаётся то, что ответило.

import { mergeByRank, sortByScore } from '../domain/merge-results.js';
import { findNamedChunks } from '../domain/named-chunks.js';
import { matchWords, normalizeQuery, queryWords } from '../domain/search-query.js';

// Весь поиск (NFR-76). Оценка чанков начинается, только если на неё осталось время.
const SEARCH_TIMEOUT_MS = 4000;
const FIND_TIMEOUT_MS = 2500;
const MIN_RERANK_MS = 500;
// Чанк с меньшей оценкой к вопросу не относится (FR-253). На проверке нужные чанки получили от 0,67,
// лучшие чанки посторонних вопросов — до 0,08 (docs/evals/llama-4-scout/document-search.md).
export const MIN_SCORE = 0.2;

class SearchTimeoutError extends Error {
  name = 'SearchTimeoutError';
}

function within(promise, timeoutMs) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new SearchTimeoutError()), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Шаг поиска: при сбое пишет причину и возвращает null.
async function attempt(step, task, timeoutMs, failures) {
  try {
    return await within(task(), timeoutMs);
  } catch (error) {
    failures.push({ step, errorName: error?.name ?? 'Error' });
    return null;
  }
}

async function findCandidates(query, { store, embed }, failures) {
  const words = queryWords(query);
  const byMeaning = async () => store.findByVector(await embed(query));
  const byWords = async () => (words.length > 0 ? store.findByWords(matchWords(words)) : []);
  const [vector, text] = await Promise.all([
    attempt('vector', byMeaning, FIND_TIMEOUT_MS, failures),
    attempt('text', byWords, FIND_TIMEOUT_MS, failures),
  ]);
  return { vector, text };
}

// Оценки чанков: Map id → оценка или null, если модель не ответила.
async function scoreChunks({ query, chunks, timeLeft }, { rerank }, failures) {
  if (chunks.length === 0) return new Map();
  const texts = chunks.map(({ text }) => text);
  const scores = await attempt(
    'rerank',
    () => rerank(query, chunks, texts),
    Math.max(timeLeft, MIN_RERANK_MS),
    failures,
  );
  return scores && new Map(chunks.map(({ id }, index) => [id, scores[index]]));
}

// Порядок чанков: сначала о тех, кого назвал вопрос (FR-286, FR-288), остальные — по оценке модели, не ниже
// порога (ADR-0019). Без оценок остаётся порядок объединения.
function orderChunks({ vector, text }, { query, found, scores }) {
  const order = mergeByRank(vector, text);
  if (!scores) return order;
  const named = findNamedChunks(
    query,
    order.map((id) => found.get(id)),
  );
  const isRelated = (id) => scores.get(id) >= MIN_SCORE && !named.includes(id);
  const related = sortByScore(order, scores).filter(isRelated);
  // Другие чанки названного корабля важнее чужих кораблей с большей оценкой (FR-288).
  const sections = new Set(named.map((id) => found.get(id).section));
  const isSameSection = (id) => sections.has(found.get(id).section);
  return [
    ...named,
    ...related.filter(isSameSection),
    ...related.filter((id) => !isSameSection(id)),
  ];
}

// deps: { store: { hasDocuments, findByVector, findByWords, readChunks }, embed(query) → вектор,
//   rerank(query, chunks, texts) → оценки }.
// → { status: 'ok', chunks: [{ id, document, section, text, tokens, score? }], failures } |
//   { status: 'no_documents' | 'failed', chunks: [], failures }.
export async function searchDocuments(rawQuery, deps) {
  const startedAt = Date.now();
  const query = normalizeQuery(rawQuery);
  const failures = [];
  const hasDocuments = await attempt('documents', deps.store.hasDocuments, 1000, failures);
  if (!hasDocuments) {
    return { status: hasDocuments === null ? 'failed' : 'no_documents', chunks: [], failures };
  }
  const { vector, text } = await findCandidates(query, deps, failures);
  if (!vector && !text) return { status: 'failed', chunks: [], failures };

  const ids = [...new Set([...(vector ?? []), ...(text ?? [])])];
  const found = await attempt('read', () => deps.store.readChunks(ids), FIND_TIMEOUT_MS, failures);
  if (!found) return { status: 'failed', chunks: [], failures };
  const isFound = (id) => found.has(id);
  const lists = { vector: (vector ?? []).filter(isFound), text: (text ?? []).filter(isFound) };
  const timeLeft = SEARCH_TIMEOUT_MS - (Date.now() - startedAt);
  const scores = await scoreChunks(
    { query, chunks: [...found.values()], timeLeft },
    deps,
    failures,
  );
  const chunks = orderChunks(lists, { query, found, scores }).map((id) => ({
    ...found.get(id),
    score: scores?.get(id),
  }));
  return { status: 'ok', chunks, failures };
}
