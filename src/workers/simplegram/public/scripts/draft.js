// Неотправленный текст на время повторного входа (AC-202). sessionStorage живёт в одной вкладке и
// очищается вместе с ней.

const DRAFT_KEY = 'simplegram.draft';

function attempt(action) {
  try {
    return action(window.sessionStorage);
  } catch (error) {
    // Хранилище запрещено: текст остаётся только на странице.
    console.warn('Draft was not saved.', error.name);
    return null;
  }
}

export const saveDraft = (text) => attempt((storage) => storage.setItem(DRAFT_KEY, text));

export function takeDraft() {
  const text = attempt((storage) => storage.getItem(DRAFT_KEY));
  attempt((storage) => storage.removeItem(DRAFT_KEY));
  return text ?? '';
}
