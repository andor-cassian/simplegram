// Правила документов (docs/specs/manage-documents.md, FR-235, FR-241, FR-245). Без HTTP и хранилища.

export const STATUS = Object.freeze({ processing: 'processing', ready: 'ready', failed: 'failed' });
export const FAILURE = Object.freeze({
  neuronLimit: 'neuronLimit',
  model: 'model',
  storage: 'storage',
});

export const MAX_FILE_BYTES = 500 * 1024;
const MAX_NAME_LENGTH = 200;
const FILE_TYPES = /\.(md|txt)$/i;

export const DEFAULT_CHUNKING = Object.freeze({ chunkSize: 300, overlap: 50 });

// Почему файл не подходит, или null. Содержимое проверяет decodeDocument.
export function fileProblem({ name, sizeBytes }) {
  if (!FILE_TYPES.test(name)) return 'Only .md and .txt files are supported.';
  if (name.length > MAX_NAME_LENGTH) return 'The file name is too long.';
  if (sizeBytes > MAX_FILE_BYTES) return 'The file is larger than 500 KB.';
  return null;
}

// { text } или { problem }. Нулевой символ бывает только в двоичных файлах и в UTF-16.
export function decodeDocument(bytes) {
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { problem: 'The file is not UTF-8 text.' };
  }
  if (text.includes('\0')) return { problem: 'The file is not UTF-8 text.' };
  if (text.trim() === '') return { problem: 'The file is empty.' };
  return { text: text.replaceAll('\r\n', '\n') };
}

// Большее перекрытие почти удваивает число чанков, а нового в них мало (FR-241).
export const isOverlapAllowed = ({ chunkSize, overlap }) => overlap <= chunkSize / 2;

// Три неудачи подряд — остановка. Лимит нейронов до сброса не пройдёт, повторять незачем (FR-245).
export const MAX_FAILURES = 3;
export const isFinalFailure = (reason, failures) =>
  reason === FAILURE.neuronLimit || failures >= MAX_FAILURES;
export const retryDelayMs = (failures) => failures * 2000;

// Идентификаторы векторов выводятся из номера чанка: для удаления не нужно их хранить.
export const chunkId = (documentId, position) => `${documentId}-${position}`;
export const chunkIds = ({ id, chunkCount }) =>
  Array.from({ length: chunkCount ?? 0 }, (_, index) => chunkId(id, index + 1));
