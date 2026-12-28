// Векторы чанков в Vectorize (ADR-0019). Привязка DOCUMENT_VECTORS — wrangler.toml. Новые векторы видны
// поиску через несколько секунд после записи.

const DELETE_BATCH = 100;

export const createVectorIndex = (index) => ({
  async save(documentId, ids, vectors) {
    await index.upsert(
      ids.map((id, position) => ({ id, values: vectors[position], metadata: { documentId } })),
    );
  },
  async remove(ids) {
    for (let start = 0; start < ids.length; start += DELETE_BATCH) {
      await index.deleteByIds(ids.slice(start, start + DELETE_BATCH));
    }
  },
});
