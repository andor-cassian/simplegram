-- Документы для поиска (docs/specs/manage-documents.md, ADR-0019). Применяет deploy.yml перед выпуском.

-- Строка — версия документа. У имени не больше одной готовой версии и одной новой: прежняя работает,
-- пока новая не готова (FR-236).
CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  text TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  uploaded_at INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('processing', 'ready', 'failed')),
  failure TEXT,
  chunk_size INTEGER NOT NULL,
  overlap INTEGER NOT NULL,
  chunk_count INTEGER,
  vector_count INTEGER NOT NULL DEFAULT 0,
  tokens INTEGER NOT NULL DEFAULT 0,
  processing_ms INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX documents_ready_name ON documents (name) WHERE status = 'ready';
CREATE UNIQUE INDEX documents_new_name ON documents (name) WHERE status <> 'ready';

-- id совпадает с идентификатором вектора в Vectorize. has_vector — вектор уже записан.
CREATE TABLE chunks (
  number INTEGER PRIMARY KEY,
  id TEXT NOT NULL UNIQUE,
  document_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  section TEXT NOT NULL,
  text TEXT NOT NULL,
  tokens INTEGER NOT NULL,
  keywords TEXT NOT NULL,
  has_vector INTEGER NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX chunks_document ON chunks (document_id, position);

-- Полнотекстовый индекс без копии текста; триггеры держат его равным таблице chunks.
CREATE VIRTUAL TABLE chunks_index USING fts5 (
  text, keywords, content = 'chunks', content_rowid = 'number', tokenize = 'porter unicode61'
);
CREATE TRIGGER chunks_added AFTER INSERT ON chunks BEGIN
  INSERT INTO chunks_index (rowid, text, keywords) VALUES (new.number, new.text, new.keywords);
END;
CREATE TRIGGER chunks_removed AFTER DELETE ON chunks BEGIN
  INSERT INTO chunks_index (chunks_index, rowid, text, keywords)
  VALUES ('delete', old.number, old.text, old.keywords);
END;

-- Параметры разбиения, одна строка (FR-241). Пусто — значения по умолчанию из кода.
CREATE TABLE chunking (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  chunk_size INTEGER NOT NULL,
  overlap INTEGER NOT NULL
);
