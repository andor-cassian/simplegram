// Подсказка настройки: знак «?» рядом с названием поля (FR-229). Текст виден, пока курсор над знаком
// или над самим текстом, при фокусе с клавиатуры и по нажатию на сенсорном экране. Esc закрывает
// подсказку, не уводя фокус (WCAG 1.4.13).

// label — подпись кнопки для диктора, text — описание; диктор читает его при фокусе.
export function createFieldHelp(name, { label, text }) {
  const wrapper = document.createElement('span');
  wrapper.className = 'help';
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'help__button';
  button.textContent = '?';
  button.setAttribute('aria-label', label);
  const tip = document.createElement('span');
  tip.className = 'help__text';
  tip.id = `${name}-help`;
  tip.setAttribute('role', 'tooltip');
  tip.textContent = text;
  tip.hidden = true;
  button.setAttribute('aria-describedby', tip.id);
  wrapper.append(button, tip);

  const show = () => {
    tip.hidden = false;
  };
  const hide = () => {
    tip.hidden = true;
  };
  wrapper.addEventListener('mouseenter', show);
  wrapper.addEventListener('mouseleave', hide);
  button.addEventListener('focus', show);
  button.addEventListener('blur', hide);
  // Safari не ставит фокус на кнопку по нажатию, поэтому показ не только по фокусу.
  button.addEventListener('click', show);
  // Курсор может стоять над знаком, когда фокус в другом месте, поэтому слушается вся страница.
  document.addEventListener('keydown', ({ key }) => {
    if (key === 'Escape') hide();
  });
  return wrapper;
}
