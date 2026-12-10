import { afterEach, describe, expect, it, vi } from 'vitest';
import { CONVERSATION_KEY, createConversationStorage } from './conversation-storage.js';

const ID = 'a1'.repeat(32);

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
}

afterEach(() => vi.restoreAllMocks());

describe('conversation storage', () => {
  it('loads a saved conversation id', () => {
    const storage = memoryStorage({ [CONVERSATION_KEY]: ID });

    expect(createConversationStorage(() => storage).load()).toBe(ID);
  });

  it('forgets a saved value that is not a conversation id', () => {
    const storage = memoryStorage({ [CONVERSATION_KEY]: '<script>' });
    const conversation = createConversationStorage(() => storage);

    expect(conversation.load()).toBeNull();
    expect(storage.data.has(CONVERSATION_KEY)).toBe(false);
  });

  it('saves and clears the id', () => {
    const storage = memoryStorage();
    const conversation = createConversationStorage(() => storage);

    conversation.set(ID);
    expect(storage.data.get(CONVERSATION_KEY)).toBe(ID);
    conversation.clear();
    expect(conversation.get()).toBeNull();
    expect(storage.data.has(CONVERSATION_KEY)).toBe(false);
  });

  it('keeps the id in page memory when browser storage is blocked (FR-26)', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const conversation = createConversationStorage(() => {
      throw new DOMException('Storage is disabled', 'SecurityError');
    });

    expect(conversation.load()).toBeNull();
    conversation.set(ID);
    expect(conversation.get()).toBe(ID);
  });
});
