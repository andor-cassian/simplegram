// Клиент API документов (UI-08). Контракт: src/contracts/http/simplegram.openapi.yaml.

import { requestAdmin } from './admin-request.js';

const URL = '/api/v1/admin/documents';
// Файл до 500 КБ при медленной связи.
const UPLOAD_TIMEOUT_MS = 60_000;

export const loadDocuments = () => requestAdmin(URL);
export const loadDocument = (id) => requestAdmin(`${URL}/${id}`);
export const deleteDocument = (id) => requestAdmin(`${URL}/${id}`, { method: 'DELETE' });
export const processDocument = (id) => requestAdmin(`${URL}/${id}/process`, { method: 'POST' });

export function uploadDocument(file, { replace = false } = {}) {
  const body = new FormData();
  body.append('file', file);
  if (replace) body.append('replace', 'true');
  return requestAdmin(URL, { method: 'POST', body }, UPLOAD_TIMEOUT_MS);
}

export const saveChunking = (values) =>
  requestAdmin(`${URL}/chunking`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(values),
  });
