// Тексты страницы «Manage Documents» (UI-05, docs/specs/manage-documents.md).

import { adminEn } from './admin-en.js';
import { en } from './en.js';

const number = (value) => value.toLocaleString('en');
const countOf = (count, one, many) => `${number(count)} ${count === 1 ? one : many}`;

export const documentsEn = {
  ...en,
  title: adminEn.title,
  backToChat: adminEn.backToChat,
  loading: 'Loading…',
  loadFailed: "Couldn't load the data.",
  documentsTitle: 'Manage Documents',
  filesLabel: 'Add documents',
  uploadNote: '.md or .txt files in UTF-8, up to 500 KB each. Do not upload personal data.',
  upload: 'Upload',
  uploading: 'uploading…',
  uploaded: 'added',
  uploadFailed: "couldn't upload, try again",
  notReplaced: 'not replaced',
  uploadResult: (name, result) => `${name}: ${result}`,
  replaceTitle: 'Replace this document?',
  replaceText: (name) =>
    `${name} already exists. The current version works until the new one is ready.`,
  replace: 'Replace',
  chunkingTitle: 'Chunking',
  chunking: {
    chunkSize: {
      label: 'Chunk size, tokens',
      range: 'From 100 to 800',
      help: 'The longest piece of text that gets its own vector. Small chunks are found more precisely, large chunks keep more context and cost the chat more tokens.',
    },
    overlap: {
      label: 'Overlap, tokens',
      range: 'From 0 to 200, up to half of the chunk size',
      help: 'How much of the previous chunk is repeated at the start of the next one, so that a thought cut at the border is not lost. More overlap means more chunks.',
    },
  },
  helpLabel: (label) => `Help: ${label}`,
  changed: adminEn.changed,
  unsavedCount: adminEn.unsavedCount,
  saveChunking: 'Save',
  chunkingSaved: 'Saved. The new values apply to the next documents.',
  chunkingFailed: "Couldn't save the values. Try again.",
  storedTitle: 'Stored documents',
  noDocuments: 'No documents yet. Add .md or .txt files.',
  size: (bytes) =>
    bytes < 1024 ? countOf(bytes, 'byte', 'bytes') : `${number(Math.round(bytes / 1024))} KB`,
  uploadedAt: (time) => `uploaded ${time}`,
  statuses: { processing: 'Processing', ready: 'Ready', failed: 'Failed' },
  splitting: 'Splitting into chunks…',
  embedding: (done, total) => `Embedding: ${number(done)} of ${number(total)} chunks`,
  chunkCount: (count) => countOf(count, 'chunk', 'chunks'),
  vectorCount: (count) => countOf(count, 'vector', 'vectors'),
  seconds: (ms) => `${(ms / 1000).toFixed(1)} s`,
  neurons: (count) => `≈${number(count)} neurons`,
  failures: {
    neuronLimit: 'Daily neuron limit reached. It resets at 00:00 UTC.',
    model: 'The embedding model did not answer.',
    storage: 'The document storage did not answer.',
  },
  hasPreviousVersion: 'The previous version works until this one is ready.',
  otherChunking: (size, overlap) =>
    `Processed with other values: chunk size ${size}, overlap ${overlap}.`,
  processAgain: 'Process again',
  processFailed: "Couldn't start processing. Try again.",
  delete: 'Delete',
  actionFor: (action, name) => `${action}: ${name}`,
  deleteTitle: 'Delete this document?',
  deleteText: (name) => `${name}, its chunks and vectors will be deleted. This cannot be undone.`,
  deleteAction: 'Delete document',
  deleting: 'Deleting…',
  deleted: 'Document deleted.',
  deleteFailed: "Couldn't delete the document. Try again.",
  documentGone: 'This document no longer exists.',
  documentReady: (name) => `${name} is ready.`,
  documentFailed: (name) => `${name} was not processed.`,
  backToDocuments: '← All documents',
  source: 'Source text',
  // Загружен — значит, вектор чанка уже в базе и поиск его найдёт.
  chunksTitle: ({ chunkCount, vectorCount }) =>
    `Chunks: ${number(vectorCount)} of ${number(chunkCount)} loaded`,
  // Текст до первого раздела.
  noSection: 'Start of the document',
  chunkTitle: ({ position, section, tokens }) =>
    [position, section || documentsEn.noSection, countOf(tokens, 'token', 'tokens')].join(' · '),
  keywords: (words) => `Keywords: ${words.join(', ') || 'none'}`,
  cancel: 'Cancel',
};
