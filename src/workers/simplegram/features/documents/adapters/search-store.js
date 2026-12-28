// Чтение для поиска по документам: D1 с индексом FTS5 и Vectorize (FR-250…FR-252). Чанки берутся
// только у документов Ready: в Vectorize вектор удалённого документа виден ещё несколько секунд.

const CANDIDATES = 20;
// Ключевые слова весят больше текста: имя корабля в заголовке важнее, чем в чужом описании.
const RELEVANCE = 'bm25(chunks_index, 1.0, 2.0)';

const CHUNK = `chunks.id, documents.name AS document, chunks.section, chunks.text, chunks.tokens
  FROM chunks JOIN documents ON documents.id = chunks.document_id AND documents.status = 'ready'`;

export const createSearchStore = ({ db, vectors }) => ({
  async hasDocuments() {
    const query = `SELECT 1 AS found FROM documents WHERE status = 'ready' LIMIT 1`;
    return (await db.prepare(query).first('found')) === 1;
  },
  // Идентификаторы чанков по BM25, лучшие первыми. expression — выражение FTS5.
  async findByWords(expression) {
    const { results } = await db
      .prepare(
        `SELECT chunks.id FROM chunks_index
         JOIN chunks ON chunks.number = chunks_index.rowid
         JOIN documents ON documents.id = chunks.document_id AND documents.status = 'ready'
         WHERE chunks_index MATCH ? ORDER BY ${RELEVANCE} LIMIT ?`,
      )
      .bind(expression, CANDIDATES)
      .all();
    return results.map(({ id }) => id);
  },
  async findByVector(vector) {
    const { matches } = await vectors.query(vector, { topK: CANDIDATES });
    return matches.map(({ id }) => id);
  },
  async readChunks(ids) {
    const { results } = await db
      .prepare(`SELECT ${CHUNK} WHERE chunks.id IN (SELECT value FROM json_each(?))`)
      .bind(JSON.stringify(ids))
      .all();
    return new Map(results.map((chunk) => [chunk.id, chunk]));
  },
});
