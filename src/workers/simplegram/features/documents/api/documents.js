// Документы для поиска (docs/specs/manage-documents.md). Контракт: src/contracts/http/simplegram.openapi.yaml,
// операции getDocuments, uploadDocument, getDocument, deleteDocument, processDocument, updateChunking.
// Роль админа проверяет index.js.

import { chunkingSchema, documentIdSchema } from '../../../../../contracts/generated/simplegram.js';
import { readJsonBody } from '../../../../../platform/json-body.js';
import { createProblemResponse } from '../../../../../platform/problem.js';
import { neuronsOf, roundNeurons } from '../../statistics/domain/call-record.js';
import { processorStub } from '../adapters/document-processor.js';
import { createDocumentsStore } from '../adapters/documents-store.js';
import { EMBEDDING_MODEL } from '../adapters/embedding-model.js';
import { createVectorIndex } from '../adapters/vector-index.js';
import {
  MAX_FILE_BYTES,
  STATUS,
  chunkIds,
  decodeDocument,
  fileProblem,
  isOverlapAllowed,
} from '../domain/document-rules.js';

const MAX_SETTINGS_BYTES = 1000;
// Запас на поля формы вокруг файла.
const MAX_UPLOAD_BYTES = MAX_FILE_BYTES + 10_000;
// Обработка начнётся и тогда, когда второй вызов объекта не дошёл.
const SPARE_START_MS = 10_000;

const invalid = (detail) => createProblemResponse(400, 'VALIDATION_ERROR', detail);
const notFound = () => createProblemResponse(404, 'DOCUMENT_NOT_FOUND');
const storeOf = (c) => createDocumentsStore(c.env.DOCUMENTS);

function answer(c, body, status = 200) {
  c.header('Cache-Control', 'no-store');
  return c.json(body, status);
}

// Время и нейроны — итог, поэтому до готовности пусты (FR-237).
function toView({ tokens, processingMs, uploadedAt, ...document }) {
  const isReady = document.status === STATUS.ready;
  const usage = { inputTokens: tokens, outputTokens: 0 };
  return {
    ...document,
    uploadedAt: new Date(uploadedAt).toISOString(),
    processingMs: isReady ? processingMs : null,
    neurons: isReady ? roundNeurons(neuronsOf(usage, EMBEDDING_MODEL.neurons)) : null,
  };
}

// { document } или { problem }.
async function findDocument(c, store) {
  const id = c.req.param('documentId');
  if (!documentIdSchema.safeParse(id).success) {
    return { problem: invalid('Document id must be 32 lowercase hexadecimal characters.') };
  }
  const document = await store.find(id);
  return document ? { document } : { problem: notFound() };
}

const removeVectors = (c, versions) =>
  createVectorIndex(c.env.DOCUMENT_VECTORS).remove(versions.flatMap(chunkIds));

// Новая версия документа и её обработка. Прежняя незаконченная версия больше не нужна.
async function addVersion(c, store, { name, text, sizeBytes }) {
  const id = crypto.randomUUID().replaceAll('-', '');
  const unfinished = (await store.versions(name)).filter(({ status }) => status !== STATUS.ready);
  await removeVectors(c, unfinished);
  const job = { documentId: id, sub: c.get('user').sub };
  const processor = processorStub(c.env.DOCUMENT_PROCESSORS, id);
  await processor.start({ ...job, delayMs: SPARE_START_MS });
  const chunking = await store.chunking();
  await store.add({ id, name, text, sizeBytes, uploadedAt: Date.now(), ...chunking });
  await processor.start(job);
  return answer(c, toView(await store.find(id)), 202);
}

export async function getDocuments(c) {
  const store = storeOf(c);
  const [documents, chunking] = await Promise.all([store.list(), store.chunking()]);
  return answer(c, { documents: documents.map(toView), chunking });
}

// { file, isReplacing } или { problem }.
async function readUpload(c) {
  if (Number(c.req.header('Content-Length') ?? 0) > MAX_UPLOAD_BYTES) {
    return { problem: 'The file is larger than 500 KB.' };
  }
  let form;
  try {
    form = await c.req.formData();
  } catch {
    // Тело не multipart/form-data или оборвано.
    return { problem: 'Send the file as multipart/form-data.' };
  }
  const file = form.get('file');
  if (!(file instanceof File)) return { problem: 'The file field is missing.' };
  const problem = fileProblem({ name: file.name, sizeBytes: file.size });
  return problem ? { problem } : { file, isReplacing: form.get('replace') === 'true' };
}

export async function uploadDocument(c) {
  const { file, isReplacing, problem } = await readUpload(c);
  if (problem) return invalid(problem);
  const decoded = decodeDocument(await file.arrayBuffer());
  if (decoded.problem) return invalid(decoded.problem);
  const store = storeOf(c);
  if (!isReplacing && (await store.versions(file.name)).length > 0) {
    return createProblemResponse(409, 'DOCUMENT_EXISTS');
  }
  return addVersion(c, store, { name: file.name, text: decoded.text, sizeBytes: file.size });
}

export async function getDocument(c) {
  const store = storeOf(c);
  const { document, problem } = await findDocument(c, store);
  if (problem) return problem;
  const [text, chunks] = await Promise.all([store.text(document.id), store.chunks(document.id)]);
  // Документ удалили между запросами.
  if (text === null) return notFound();
  return answer(c, { document: toView(document), text, chunks });
}

// Сначала векторы: если удаление прервётся, документ останется в списке и его можно удалить снова.
export async function deleteDocument(c) {
  const store = storeOf(c);
  const { document, problem } = await findDocument(c, store);
  if (problem) return problem;
  const versions = await store.versions(document.name);
  await removeVectors(c, versions);
  await store.remove(versions.map(({ id }) => id));
  return c.body(null, 204);
}

export async function processDocument(c) {
  const store = storeOf(c);
  const { document, problem } = await findDocument(c, store);
  if (problem) return problem;
  if (document.status === STATUS.ready) {
    const text = await store.text(document.id);
    return text === null ? notFound() : addVersion(c, store, { ...document, text });
  }
  if (document.status === STATUS.failed) {
    await store.setStatus(document.id, STATUS.processing);
    await processorStub(c.env.DOCUMENT_PROCESSORS, document.id).start({
      documentId: document.id,
      sub: c.get('user').sub,
    });
  }
  const current = await store.find(document.id);
  return current ? answer(c, toView(current), 202) : notFound();
}

export async function updateChunking(c) {
  const { body, problem } = await readJsonBody(c, MAX_SETTINGS_BYTES);
  if (problem) return problem;
  const parsed = chunkingSchema.safeParse(body);
  if (!parsed.success) {
    return invalid('Chunk size must be 100 to 800 tokens, overlap 0 to 200 tokens.');
  }
  if (!isOverlapAllowed(parsed.data)) {
    return invalid('Overlap must not be larger than half of the chunk size.');
  }
  await storeOf(c).saveChunking(parsed.data);
  return answer(c, parsed.data);
}
