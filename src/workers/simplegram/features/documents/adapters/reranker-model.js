// Модель переранжирования (ADR-0019): читает вопрос вместе с каждым чанком и ставит оценку от 0 до 1.
// Ответ без usage, поэтому токены считаются нашим словарём, как у bge-m3 (FR-246, FR-262).

export const RERANKER_MODEL = Object.freeze({
  id: '@cf/baai/bge-reranker-base',
  name: 'BGE Reranker',
  // Нейронов за миллион токенов; за выход модель ничего не берёт.
  neurons: Object.freeze({ input: 283, output: 0 }),
});

// → оценки в порядке texts. Ошибку модели обрабатывает поиск.
export async function rerankTexts(ai, query, texts) {
  const { response } = await ai.run(RERANKER_MODEL.id, {
    query,
    contexts: texts.map((text) => ({ text })),
  });
  if (!Array.isArray(response)) throw new Error('Unexpected reranker answer');
  const scores = new Array(texts.length).fill(0);
  for (const { id, score } of response) scores[id] = score;
  return scores;
}
