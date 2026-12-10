import { describe, expect, it } from 'vitest';
import { createChatState } from './chat-state.js';

function setup() {
  const views = [];
  let key = 0;
  const state = createChatState(
    (view) => views.push(structuredClone(view)),
    () => `key-${(key += 1)}`,
  );
  return { state, last: () => views.at(-1) };
}

describe('chat state', () => {
  it('keeps one idempotency key per message, also after Retry', () => {
    const { state } = setup();
    const first = state.addMessage('Hello');
    const second = state.addMessage('Again');

    state.markFailed(first, 'server');
    state.markSending(first);

    expect(state.getKey(first)).toBe('key-1');
    expect(state.getKey(second)).toBe('key-2');
  });

  it('puts restored pairs before messages sent while loading (FR-22)', () => {
    const { state, last } = setup();
    state.setStatus('loading');
    state.addMessage('Typed while loading');

    state.restore([{ text: 'My name is Ann', reply: 'Hi Ann' }], true);

    expect(last().status).toBe('ready');
    expect(last().truncated).toBe(true);
    expect(last().messages.map(({ text, status }) => [text, status])).toEqual([
      ['My name is Ann', 'sent'],
      ['Typed while loading', 'sending'],
    ]);
  });

  it('New chat forgets messages, so a late reply finds nothing (FR-23)', () => {
    const { state, last } = setup();
    const id = state.addMessage('Hello');
    state.markDeleteFailed();

    state.reset();

    expect(state.has(id)).toBe(false);
    expect(last()).toEqual({
      messages: [],
      status: 'ready',
      truncated: false,
      deleteFailed: false,
    });
    expect(state.addMessage('New')).not.toBe(id);
  });
});
