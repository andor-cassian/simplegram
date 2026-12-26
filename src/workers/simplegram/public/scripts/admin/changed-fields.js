// Подсветка несохранённых правок (docs/specs/admin.md, FR-168): рамка поля, слово «Changed» у
// названия и общее число правок у кнопки Save. Слово нужно, потому что цвет различают не все.

// Имена полей, которые отличаются от сохранённых: values.<имя> и prompts.<имя>.
export function changedNames(form, saved) {
  return ['values', 'prompts'].flatMap((kind) =>
    Object.keys(form[kind])
      .filter((name) => form[kind][name] !== saved[kind][name])
      .map((name) => `${kind}.${name}`),
  );
}

function setText(element, text) {
  // Повторная запись того же текста заставила бы экранный диктор прочитать его ещё раз.
  if (element.textContent !== text) element.textContent = text;
}

// changes: { shown: имена изменённых полей на экране, count: число всех правок }.
export function renderChanged(form, changes, texts) {
  form.querySelectorAll('[data-field]').forEach((mark) => {
    const input = document.getElementById(mark.dataset.input);
    const isChanged = changes.shown.includes(mark.dataset.field);
    input.toggleAttribute('data-changed', isChanged);
    setText(mark, isChanged ? texts.changed : '');
  });
  const total = form.querySelector('#unsaved-count');
  setText(total, changes.count > 0 ? texts.unsavedCount(changes.count) : '');
}
