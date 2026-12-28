// Параметры разбиения на странице «Manage Documents» (FR-241). Границы проверяет сервер.
// Несохранённые правки подсвечены так же, как в настройках (FR-168).

import { renderChanged } from './changed-fields.js';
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
  const mark = document.createElement('span');
  mark.className = 'field__changed';
  mark.id = `${name}-changed`;
  Object.assign(mark.dataset, { field: name, input: name });
  head.append(caption, createFieldHelp(name, { label: texts.helpLabel(label), text: help }), mark);
  const input = document.createElement('input');
  input.className = 'field__input';
  input.id = name;
  input.type = 'number';
  input.setAttribute('aria-describedby', `${name}-changed ${name}-range chunking-error`);
  const note = document.createElement('p');
  note.className = 'field__range';
  note.id = `${name}-range`;
  note.textContent = range;
  field.append(head, input, note);
  return field;
}

// save(values) → { status, detail? }; onSaved — после удачного сохранения, onEdited — после правки.
export function setupChunking({ texts, save, onSaved, onEdited }) {
  byId('chunking-fields').append(...NAMES.map((name) => createField(name, texts)));
  const form = byId('chunking-form');
  let saved = null;
  const changed = () => NAMES.filter((name) => saved && byId(name).value !== String(saved[name]));
  const showChanged = () => {
    const shown = changed();
    renderChanged(form, { shown, count: shown.length }, texts);
  };
  const fill = (values) => {
    saved = values;
    for (const name of NAMES) byId(name).value = values[name];
    showChanged();
  };
  form.addEventListener('input', () => {
    showChanged();
    onEdited();
  });
  form.addEventListener('submit', async (event) => {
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
    fill(body);
    onSaved();
  });
  return function showChunking(values) {
    // Обновление списка не перезаписывает поля, которые админ сейчас меняет.
    if (changed().length === 0) fill(values);
  };
}
