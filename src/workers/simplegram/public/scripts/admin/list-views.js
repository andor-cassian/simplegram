// Страница админки из видов «список → элемент → элемент»: переход, загрузка, кнопки списка. Общее для
// «User chats» и «Statistics». Тексты выводятся только через textContent (TM-002).

const byId = (id) => document.getElementById(id);

export const formatTime = (iso) =>
  new Date(iso).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });
export const joined = (...parts) => parts.filter(Boolean).join(' · ');

// Показывает один из видов. Фокус — на его заголовок: прежняя кнопка уже скрыта (A11Y-03).
export function showOneOf(views, name, { focus = true } = {}) {
  views.forEach((view) => (byId(`${view}-view`).hidden = view !== name));
  if (!focus) return;
  byId(`${name}-title`).focus();
  window.scrollTo(0, 0);
}

// Состояние вида: 'loading' | 'failed' | 'ready'.
function setLoadState(name, state) {
  byId(`${name}-loading`).hidden = state !== 'loading';
  byId(`${name}-error`).hidden = state !== 'failed';
}

// load(view, request) → результат или null, если он уже не нужен или показана ошибка.
export function createLoader() {
  // Номер последней загрузки: ответ, пришедший после перехода, отбрасывается.
  let lastLoad = 0;
  return async (view, request) => {
    lastLoad += 1;
    const current = lastLoad;
    setLoadState(view, 'loading');
    const result = await request();
    if (current !== lastLoad) {
      setLoadState(view, 'ready');
      return null;
    }
    if (result.status === 'denied') window.location.replace('/');
    setLoadState(view, result.status === 'failed' ? 'failed' : 'ready');
    return ['ok', 'notFound'].includes(result.status) ? result : null;
  };
}

export function createItem({ title, details, onOpen }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'chats__item';
  for (const [name, text] of Object.entries({ title, details })) {
    const line = document.createElement('span');
    line.className = `chats__item-${name}`;
    line.textContent = text;
    button.append(line);
  }
  button.addEventListener('click', onOpen);
  const item = document.createElement('li');
  item.append(button);
  return item;
}
