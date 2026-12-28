// Тексты вызовов модели в хранилище своего разговора (docs/specs/statistics.md, FR-220): удаляются
// вместе с ним. Таблица создаётся при первой записи, deleteAll удаляет и её.

const SCHEMA = `CREATE TABLE IF NOT EXISTS model_calls (
  id TEXT PRIMARY KEY, kind TEXT NOT NULL, messages TEXT NOT NULL, output TEXT
)`;

export function saveCallTexts(storage, texts) {
  storage.transactionSync(() => {
    storage.sql.exec(SCHEMA);
    for (const { id, kind, messages, tools, output } of texts) {
      storage.sql.exec(
        'INSERT OR IGNORE INTO model_calls VALUES (?, ?, ?, ?)',
        id,
        kind,
        JSON.stringify(tools ? { messages, tools } : messages),
        output,
      );
    }
  });
}

// { kind, messages, tools?, output } или null. Вызов с инструментами хранит их рядом с сообщениями.
export function findCallText(storage, id) {
  storage.sql.exec(SCHEMA);
  const [row] = storage.sql
    .exec('SELECT kind, messages, output FROM model_calls WHERE id = ?', id)
    .toArray();
  if (!row) return null;
  const sent = JSON.parse(row.messages);
  return { ...row, ...(Array.isArray(sent) ? { messages: sent } : sent) };
}
