// Параметры разбиения на странице «Manage Documents» (FR-241). Границы проверяет сервер.

import { createFieldHelp } from './field-help.js';

const NAMES = ['chunkSize', 'overlap'];
const byId = (id) => document.getElementById(id);

function createField(name, texts) {
  const { label, range, help } = texts.chunking[name];
  const field = document.createElement('div');
  field.className = 'field';
  const head = document.createElement('div');
  head.className = 'field__head';
  const caption = document.createElement('label');
  caption.className = 'field__label';
  caption.htmlFor = name;
  caption.textContent = label;
  head.append(caption, createFieldHelp(name, { label: texts.helpLabel(label), text: help }));
  const input = document.createElement('input');
  input.className = 'field__input';
  input.id = name;
  input.type = 'number';
  input.setAttribute('aria-describedby', `${name}-range chunking-error`);
  const note = document.createElement('p');
  note.className = 'field__range';
  note.id = `${name}-range`;
  note.textContent = range;
  field.append(head, input, note);
  return field;
}

// save(values) → { status, detail? }; onSaved(values) — после удачного сохранения.
export function setupChunking({ texts, save, onSaved }) {
  byId('chunking-fields').append(...NAMES.map((name) => createField(name, texts)));
  // Пока админ меняет поле, обновление списка его не перезаписывает.
  let isEdited = false;
  byId('chunking-form').addEventListener('input', () => {
    isEdited = true;
  });
  byId('chunking-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = byId('chunking-save');
    const values = Object.fromEntries(NAMES.map((name) => [name, byId(name).valueAsNumber]));
    button.disabled = true;
    byId('chunking-error').textContent = '';
    const { status, detail, body } = await save(values);
    button.disabled = false;
    if (status !== 'ok') {
      byId('chunking-error').textContent = detail ?? texts.chunkingFailed;
      return;
    }
    isEdited = false;
    onSaved(body);
  });
  return function showChunking(values) {
    if (isEdited) return;
    for (const name of NAMES) byId(name).value = values[name];
  };
}
