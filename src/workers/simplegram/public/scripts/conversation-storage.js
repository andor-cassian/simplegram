// Идентификатор разговора в браузере (FR-06). Если хранилище браузера запрещено, идентификатор
// живёт только в памяти страницы до её обновления (FR-26, AC-31).

export const CONVERSATION_KEY = 'simplegram.conversation';
const CONVERSATION_ID = /^[0-9a-f]{64}$/;

// getStorage — функция, а не объект: в браузере с запретом хранилища исключение
// бросает уже само обращение к window.localStorage.
export function createConversationStorage(getStorage) {
  let current = null;

  const attempt = (action) => {
    try {
      return action(getStorage());
    } catch (error) {
      console.warn('Conversation is not saved in this browser.', error.name);
      return null;
    }
  };

  return {
    // Читает сохранённый идентификатор. Значение не по формату забывается.
    load() {
      const saved = attempt((storage) => storage.getItem(CONVERSATION_KEY));
      current = CONVERSATION_ID.test(saved ?? '') ? saved : null;
      if (saved !== null && current === null) {
        attempt((storage) => storage.removeItem(CONVERSATION_KEY));
      }
      return current;
    },
    get: () => current,
    set(conversationId) {
      if (conversationId === current) return;
      current = conversationId;
      attempt((storage) => storage.setItem(CONVERSATION_KEY, conversationId));
    },
    clear() {
      current = null;
      attempt((storage) => storage.removeItem(CONVERSATION_KEY));
    },
  };
}
