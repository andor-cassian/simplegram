import { describe, expect, it, vi } from 'vitest';
import { en as texts } from '../i18n/en.js';
import { ChatTabs } from './chat-tabs.js';

const chat = (id, title = `Question ${id}`) => ({ id, title, model: 'Llama 4' });
const listOf = (...conversations) => ({ conversations, newConversationModel: 'GPT-OSS' });

function setup(...conversations) {
  const onChange = vi.fn();
  const tabs = new ChatTabs(onChange);
  tabs.start(listOf(...conversations), conversations.at(-1)?.id ?? null);
  return { tabs, onChange };
}

const ids = (tabs) => tabs.all.map(({ conversationId }) => conversationId);
const names = (tabs) => tabs.all.map((tab) => tabs.nameOf(tab, texts));

describe('chat tabs', () => {
  it('starts with one empty tab named after the model of new chats', () => {
    const { tabs } = setup();

    expect(names(tabs)).toEqual(['GPT-OSS · New chat']);
    expect(tabs.isEmpty(tabs.selected)).toBe(true);
  });

  it('keeps messages typed before the list arrives in the latest chat', () => {
    const tabs = new ChatTabs(() => {});
    const first = tabs.selected;
    first.state.addMessage('Typed early');

    tabs.start(listOf(chat('a'), chat('b')), 'a');

    expect(ids(tabs)).toEqual(['a', 'b']);
    expect(tabs.selected).toBe(first);
    expect(tabs.all[0].view.messages).toHaveLength(1);
  });

  it('adds the current chat even if the list does not have it', () => {
    const tabs = new ChatTabs(() => {});
    tabs.start(listOf(chat('a')), 'gone');

    expect(ids(tabs)).toEqual(['a', 'gone']);
    expect(names(tabs)[1]).toBe('Chat');
  });

  it('names a new chat by its first message at once, in one line', () => {
    const { tabs } = setup();
    tabs.nameByMessage(tabs.selected, 'How long\n is  the Venator?');
    tabs.nameByMessage(tabs.selected, 'Second message');

    expect(names(tabs)).toEqual(['GPT-OSS · How long is the Venator?']);
  });

  it('allows three tabs and adds chats from another device only when asked', () => {
    const { tabs } = setup(chat('a'));
    tabs.update(listOf(chat('a', 'Renamed'), chat('b')));
    expect(names(tabs)).toEqual(['Llama 4 · Renamed']);

    tabs.update(listOf(chat('a'), chat('b')), { withMissing: true });
    tabs.add();

    expect(ids(tabs)).toEqual(['a', 'b', null]);
    expect(tabs.canAdd).toBe(false);
  });

  it('selects the right neighbour after closing, then the left one, then an empty tab', () => {
    const { tabs } = setup(chat('a'), chat('b'), chat('c'));
    tabs.select(tabs.all[1]);

    tabs.remove(tabs.all[1]);
    expect(tabs.selected.conversationId).toBe('c');
    tabs.remove(tabs.all[1]);
    expect(tabs.selected.conversationId).toBe('a');
    tabs.remove(tabs.all[0]);
    expect(ids(tabs)).toEqual([null]);
  });

  it('keeps the selected tab when another one is closed', () => {
    const { tabs } = setup(chat('a'), chat('b'));

    tabs.remove(tabs.all[0]);

    expect(tabs.selected.conversationId).toBe('b');
  });
});
