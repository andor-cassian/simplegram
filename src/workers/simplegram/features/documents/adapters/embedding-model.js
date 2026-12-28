// Модель эмбеддингов (ADR-0019): текст → 1 024 числа. Ответ без usage (проверено 2026-12-28), поэтому
// нейроны считаются по нашему числу токенов (FR-246).

export const EMBEDDING_MODEL = Object.freeze({
  id: '@cf/baai/bge-m3',
  name: 'BGE-M3',
  dimensions: 1024,
  // Нейронов за миллион токенов; за выход модель ничего не берёт.
  neurons: Object.freeze({ input: 1075, output: 0 }),
});
const TIMEOUT_MS = 30_000;
const LIMIT_REACHED = /daily free allocation|\b4006\b/i;

class EmbeddingTimeoutError extends Error {}

function withTimeout(promise) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new EmbeddingTimeoutError()), TIMEOUT_MS);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

const isValid = (vectors, count) =>
  Array.isArray(vectors) &&
  vectors.length === count &&
  vectors.every((vector) => vector?.length === EMBEDDING_MODEL.dimensions);

// { ok: true, vectors } | { ok: false, outcome, isLimitReached, errorName?, errorMessage? }.
export async function embedTexts(ai, texts) {
  const failed = (outcome, error) => ({
    ok: false,
    outcome,
    isLimitReached: LIMIT_REACHED.test(error?.message ?? ''),
    errorName: error?.name,
    errorMessage: error?.message,
  });
  if (!ai) return failed('binding_missing');
  try {
    const { data } = await withTimeout(ai.run(EMBEDDING_MODEL.id, { text: texts }));
    return isValid(data, texts.length)
      ? { ok: true, vectors: data }
      : failed('error', new Error('Unexpected embedding shape'));
  } catch (error) {
    return failed(error instanceof EmbeddingTimeoutError ? 'timeout' : 'error', error);
  }
}
