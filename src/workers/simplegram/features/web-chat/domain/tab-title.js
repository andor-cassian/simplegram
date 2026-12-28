// Название вкладки (docs/specs/chat-tabs.md, FR-269): начало первого сообщения одной строкой. Страница
// показывает столько, сколько помещается, поэтому лишнее не передаётся.

const MAX_TITLE_LENGTH = 80;

export function tabTitle(text) {
  const line = (text ?? '').replace(/\s+/g, ' ').trim();
  // Длина по контракту — в единицах UTF-16; половина эмодзи в конце не остаётся.
  const title = line.slice(0, MAX_TITLE_LENGTH).replace(/[\uD800-\uDBFF]$/, '');
  return title || null;
}
