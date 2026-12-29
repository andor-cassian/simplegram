// Документы и чанки в D1 (ADR-0019). Привязка DOCUMENTS — wrangler.toml, таблицы — migrations/.
// Значения передаются параметрами (SEC-04).

import { DEFAULT_CHUNKING, STATUS, chunkId } from '../domain/document-rules.js';

const FIELDS = `id, name, size_bytes AS sizeBytes, uploaded_at AS uploadedAt, status, failure,
  chunk_size AS chunkSize, overlap, chunk_count AS chunkCount, vector_count AS vectorCount, tokens,
  processing_ms AS processingMs`;

// Прежняя версия видна отдельной отметкой, а не строкой (FR-236).
const LIST = `SELECT ${FIELDS},
    status <> 'ready' AND EXISTS (
      SELECT 1 FROM documents AS old WHERE old.name = documents.name AND old.status = 'ready'
    ) AS hasPreviousVersion
  FROM documents`;
const IS_SHOWN = `(status <> 'ready' OR NOT EXISTS (
    SELECT 1 FROM documents AS new WHERE new.name = documents.name AND new.status <> 'ready'
  ))`;

const toDocument = (row) => row && { ...row, hasPreviousVersion: Boolean(row.hasPreviousVersion) };

const readDocuments = (db) => ({
  async list() {
    const { results } = await db
      .prepare(`${LIST} WHERE ${IS_SHOWN} ORDER BY uploaded_at DESC, name`)
      .all();
    return results.map(toDocument);
  },
  async find(id) {
    return toDocument(await db.prepare(`${LIST} WHERE id = ?`).bind(id).first());
  },
  // Все версии документа: готовая и новая.
  async versions(name) {
    const query = `SELECT ${FIELDS} FROM documents WHERE name = ?`;
    return (await db.prepare(query).bind(name).all()).results;
  },
  async text(id) {
    return (
      (await db.prepare('SELECT text FROM documents WHERE id = ?').bind(id).first('text')) ?? null
    );
  },
  async chunks(documentId) {
    const { results } = await db
      .prepare(
        `SELECT position, section, text, tokens, keywords FROM chunks
         WHERE document_id = ? ORDER BY position`,
      )
      .bind(documentId)
      .all();
    return results.map((chunk) => ({ ...chunk, keywords: JSON.parse(chunk.keywords) }));
  },
});

const runner =
  (db) =>
  (query, ...values) =>
    db.prepare(query).bind(...values);

const changeDocuments = (db) => {
  const run = runner(db);
  const removal = (id) => [
    run('DELETE FROM chunks WHERE document_id = ?', id),
    run('DELETE FROM documents WHERE id = ?', id),
  ];
  return {
    // Новая версия занимает место прежней новой, если та не готова.
    async add({ id, name, text, sizeBytes, uploadedAt, chunkSize, overlap }) {
      const isUnfinished = `name = ? AND status <> 'ready'`;
      await db.batch([
        run(
          `DELETE FROM chunks WHERE document_id IN (SELECT id FROM documents WHERE ${isUnfinished})`,
          name,
        ),
        run(`DELETE FROM documents WHERE ${isUnfinished}`, name),
        run(
          `INSERT INTO documents (id, name, text, size_bytes, uploaded_at, status, chunk_size, overlap)
           VALUES (?, ?, ?, ?, ?, 'processing', ?, ?)`,
          ...[id, name, text, sizeBytes, uploadedAt, chunkSize, overlap],
        ),
      ]);
    },
    async remove(ids) {
      if (ids.length > 0) await db.batch(ids.flatMap(removal));
    },
    async setStatus(id, status, failure = null) {
      await run(
        'UPDATE documents SET status = ?, failure = ? WHERE id = ?',
        status,
        failure,
        id,
      ).run();
    },
  };
};

const saveResults = (db) => {
  const run = runner(db);
  return {
    // Чанки одним запросом: их бывает больше тысячи. Повтор после сбоя ничего не меняет.
    async saveChunks(id, chunks) {
      const rows = chunks.map((chunk) => ({
        ...chunk,
        id: chunkId(id, chunk.position),
        keywords: JSON.stringify(chunk.keywords),
      }));
      await db.batch([
        run(
          `INSERT OR IGNORE INTO chunks (id, document_id, position, section, text, tokens, keywords)
           SELECT value ->> 'id', documents.id, value ->> 'position', value ->> 'section',
                  value ->> 'text', value ->> 'tokens', value ->> 'keywords'
           FROM json_each(?) JOIN documents ON documents.id = ?`,
          JSON.stringify(rows),
          id,
        ),
        run('UPDATE documents SET chunk_count = ? WHERE id = ?', chunks.length, id),
      ]);
    },
    // Готовая версия заменяет прежнюю одним действием: поиск всегда видит ровно одну. → есть ли ещё
    // новая версия: если её успели удалить или заменить, прежняя остаётся.
    async makeReady(id, name) {
      const isOld = `name = ?1 AND status = 'ready' AND id <> ?2
        AND EXISTS (SELECT 1 FROM documents WHERE id = ?2)`;
      const results = await db.batch([
        run(
          `DELETE FROM chunks WHERE document_id IN (SELECT id FROM documents WHERE ${isOld})`,
          name,
          id,
        ),
        run(`DELETE FROM documents WHERE ${isOld}`, name, id),
        run('UPDATE documents SET status = ?, failure = NULL WHERE id = ?', STATUS.ready, id),
      ]);
      return results.at(-1).meta.changes > 0;
    },
  };
};

const trackVectors = (db) => ({
  async nextWithoutVector(documentId, limit) {
    const { results } = await db
      .prepare(
        `SELECT id, text, tokens FROM chunks
         WHERE document_id = ? AND has_vector = 0 ORDER BY position LIMIT ?`,
      )
      .bind(documentId, limit)
      .all();
    return results;
  },
  // Отмечает записанные векторы → есть ли ещё документ: его могли удалить, пока отвечала модель.
  // tokens — оплаченные токены порции, у документа копится их сумма (FR-246).
  async markVectors(documentId, { ids, tokens, durationMs }) {
    const [, result] = await db.batch([
      db
        .prepare('UPDATE chunks SET has_vector = 1 WHERE id IN (SELECT value FROM json_each(?))')
        .bind(JSON.stringify(ids)),
      db
        .prepare(
          `UPDATE documents SET processing_ms = processing_ms + ?2, tokens = tokens + ?3,
             vector_count = (SELECT COUNT(*) FROM chunks WHERE document_id = ?1 AND has_vector = 1)
           WHERE id = ?1`,
        )
        .bind(documentId, durationMs, tokens),
    ]);
    return result.meta.changes > 0;
  },
});

const keepChunking = (db) => ({
  async chunking() {
    const row = await db
      .prepare('SELECT chunk_size AS chunkSize, overlap FROM chunking WHERE id = 1')
      .first();
    return row ?? { ...DEFAULT_CHUNKING };
  },
  async saveChunking({ chunkSize, overlap }) {
    await db
      .prepare('INSERT OR REPLACE INTO chunking (id, chunk_size, overlap) VALUES (1, ?, ?)')
      .bind(chunkSize, overlap)
      .run();
  },
});

export const createDocumentsStore = (db) => ({
  ...readDocuments(db),
  ...changeDocuments(db),
  ...saveResults(db),
  ...trackVectors(db),
  ...keepChunking(db),
});
