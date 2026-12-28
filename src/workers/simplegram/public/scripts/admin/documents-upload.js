// Загрузка файлов на странице «Manage documents» (FR-235, FR-236): по одному, причина отказа — рядом с
// именем файла, остальные загружаются дальше.

import { uploadDocument } from './documents-api.js';
import { renderUploadResults } from './documents-view.js';
import { confirmDeletion } from './user-chats-view.js';

const byId = (id) => document.getElementById(id);

async function uploadOne(file, texts) {
  const result = await uploadDocument(file);
  if (result.code !== 'DOCUMENT_EXISTS') return result;
  const isConfirmed = await confirmDeletion({
    title: texts.replaceTitle,
    text: texts.replaceText(file.name),
    action: texts.replace,
  });
  return isConfirmed ? uploadDocument(file, { replace: true }) : { status: 'cancelled' };
}

const resultOf = ({ status, detail }, texts) => {
  if (status === 'ok') return { text: texts.uploaded };
  if (status === 'cancelled') return { text: texts.notReplaced };
  return { text: detail ?? texts.uploadFailed, isError: true };
};

export function setupUpload({ texts, onUploaded }) {
  byId('upload-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = byId('upload-files');
    const button = byId('upload-button');
    const results = [];
    button.disabled = true;
    for (const file of [...input.files]) {
      const { name } = file;
      renderUploadResults([...results, { name, text: texts.uploading }], texts);
      const result = await uploadOne(file, texts);
      if (result.status === 'denied') window.location.replace('/');
      results.push({ name, ...resultOf(result, texts) });
      renderUploadResults(results, texts);
      if (result.status === 'ok') onUploaded();
    }
    input.value = '';
    button.disabled = false;
  });
}
