// Вкладки чатов (docs/specs/chat-tabs.md, FR-267…FR-273). Список, выбранная вкладка и названия, без
// отрисовки и запросов. У каждой вкладки свои лента, очередь отправки и набранный текст, поэтому
// ответ приходит в свой чат, даже если выбран другой.

import { createChatState } from './chat-state.js';
import { createSendQueue } from './send-queue.js';

export const MAX_TABS = 3;

const oneLine = (text) => text.replace(/\s+/g, ' ').trim();

// isLoaded: переписка уже на странице; у чата с сервера она загружается при первом открытии.
function createTab(key, { id = null, title = null, model = null }, onChange) {
  const tab = {
    key,
    conversationId: id,
    title,
    model,
    isLoaded: id === null,
    isClosed: false,
    hasNews: false,
    draft: '',
    queue: createSendQueue(),
    view: { messages: [], status: 'ready', truncated: false },
  };
  tab.state = createChatState((view) => {
    tab.view = view;
    onChange();
  });
  return tab;
}

export class ChatTabs {
  #tabs = [];
  #selected;
  #nextKey = 1;
  // Короткое имя модели, на которой начнётся новый чат.
  #newChatModel = null;
  #onChange;

  // onChange вызывается после каждого изменения вкладок или ленты любой из них.
  constructor(onChange) {
    this.#onChange = onChange;
    this.#selected = this.#append();
  }

  #create(chat = {}) {
    return createTab(this.#nextKey++, chat, this.#onChange);
  }

  #append(chat) {
    const tab = this.#create(chat);
    this.#tabs.push(tab);
    return tab;
  }

  get all() {
    return this.#tabs;
  }

  get selected() {
    return this.#selected;
  }

  get canAdd() {
    return this.#tabs.length < MAX_TABS;
  }

  isEmpty(tab) {
    return tab.conversationId === null && tab.view.messages.length === 0;
  }

  // Название: модель и начало первого сообщения (FR-269).
  nameOf(tab, texts) {
    const isStarted = tab.conversationId !== null || tab.title !== null;
    if (!isStarted) return texts.tabName(this.#newChatModel, texts.newChat);
    return texts.tabName(tab.model, tab.title ?? texts.untitledChat);
  }

  // Первый ответ сервера: вкладка, открытая до него, становится чатом с самым поздним сообщением, и
  // сообщение, отправленное раньше времени, попадает в него. currentId может не быть в списке:
  // чат истёк, и об этом скажет загрузка переписки.
  start({ conversations, newConversationModel }, currentId) {
    this.#newChatModel = newConversationModel;
    const first = this.#selected;
    const current = conversations.find(({ id }) => id === currentId);
    if (currentId !== null) {
      Object.assign(first, {
        conversationId: currentId,
        isLoaded: false,
        title: current?.title ?? null,
        model: current?.model ?? null,
      });
    }
    this.#tabs = conversations.map((chat) => (chat === current ? first : this.#create(chat)));
    if (!current) this.#tabs.push(first);
    this.#onChange();
  }

  // Свежие названия и модель нового чата. withMissing — добавить чаты, открытые на другом устройстве.
  update({ conversations, newConversationModel }, { withMissing = false } = {}) {
    this.#newChatModel = newConversationModel;
    for (const chat of conversations) {
      const tab = this.#tabs.find(({ conversationId }) => conversationId === chat.id);
      if (tab) Object.assign(tab, { title: chat.title, model: chat.model });
      else if (withMissing) this.#append(chat);
    }
    this.#onChange();
  }

  // Первое сообщение даёт название сразу, не дожидаясь ответа.
  nameByMessage(tab, text) {
    if (tab.title !== null || tab.conversationId !== null) return;
    Object.assign(tab, { title: oneLine(text), model: this.#newChatModel });
  }

  // Чат истёк или закрыт на другом устройстве: вкладка начнёт новый.
  detach(tab) {
    Object.assign(tab, { conversationId: null, title: null, model: null, isLoaded: true });
  }

  add() {
    this.#selected = this.#append();
    this.#onChange();
  }

  select(tab) {
    this.#selected = tab;
    tab.hasNews = false;
    this.#onChange();
  }

  // Выбирается соседняя вкладка справа, без неё — слева; после последней — пустая (FR-277).
  remove(tab) {
    const index = this.#tabs.indexOf(tab);
    tab.isClosed = true;
    this.#tabs = this.#tabs.filter((item) => item !== tab);
    if (this.#tabs.length === 0) this.#append();
    const next =
      this.#selected === tab ? this.#tabs[Math.min(index, this.#tabs.length - 1)] : this.#selected;
    this.select(next);
  }
}
