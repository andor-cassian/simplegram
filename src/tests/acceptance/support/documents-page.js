// Помощники приёмочных тестов страницы «Manage documents» (не тесты). Изменять только по явному запросу
// инженера (DEV-03). Добавлены с разрешения инженера 2026-12-28.

import { json, problem } from './page.js';

export const LIST = '**/api/v1/admin/documents';
export const id = (digit) => digit.repeat(32);
export const documentOf = (changes = {}) => ({
  id: id('a'),
  name: 'ships.md',
  sizeBytes: 18_432,
  uploadedAt: '2026-12-28T18:00:00.000Z',
  status: 'ready',
  chunkCount: 24,
  vectorCount: 24,
  processingMs: 4200,
  neurons: 6.31,
  failure: null,
  chunkSize: 300,
  overlap: 50,
  hasPreviousVersion: false,
  ...changes,
});
export const processing = (changes = {}) =>
  documentOf({ status: 'processing', processingMs: null, neurons: null, ...changes });
const CHUNKS = [
  {
    position: 1,
    section: 'Imperial I',
    text: 'Ships\nImperial I\n\n<b>TIE</b>',
    tokens: 12,
    keywords: ['TIE/ln'],
  },
  {
    position: 2,
    section: 'Imperial II',
    text: 'Ships\nImperial II\n\nShields',
    tokens: 9,
    keywords: [],
  },
];

// Сервер в памяти теста: список, загрузка, удаление. onUpload решает ответ на загрузку.
export async function stubServer(page, { documents = [], onUpload } = {}) {
  const server = {
    documents,
    chunking: { chunkSize: 300, overlap: 50 },
    uploads: [],
    processed: [],
    listCalls: 0,
    listStatus: 200,
  };
  await page.route(LIST, async (route) => {
    const request = route.request();
    if (request.method() === 'POST') {
      const body = request.postDataBuffer().toString('utf8');
      const name = /filename="([^"]+)"/.exec(body)[1];
      const upload = { name, isReplacing: body.includes('name="replace"') };
      server.uploads.push(upload);
      return route.fulfill(onUpload(upload, server));
    }
    server.listCalls += 1;
    if (server.listStatus !== 200)
      return route.fulfill(problem(server.listStatus, 'INTERNAL_ERROR'));
    const { documents: list, chunking } = server;
    return route.fulfill(json({ documents: list, chunking }));
  });
  await page.route(`${LIST}/*`, (route) => {
    const own = server.documents.find((item) => route.request().url().endsWith(item.id));
    if (!own) return route.fulfill(problem(404, 'DOCUMENT_NOT_FOUND'));
    if (route.request().method() === 'DELETE') {
      server.documents = server.documents.filter((item) => item !== own);
      return route.fulfill({ status: 204 });
    }
    return route.fulfill(json({ document: own, text: '# Ships', chunks: CHUNKS }));
  });
  await page.route(`${LIST}/*/process`, (route) => {
    server.processed.push(route.request().url().split('/').at(-2));
    server.documents = [processing({ chunkCount: 25, vectorCount: 20 })];
    return route.fulfill(json(server.documents[0], 202));
  });
  return server;
}
