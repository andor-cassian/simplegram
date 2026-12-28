// Отрисовка полосы вкладок (docs/specs/chat-tabs.md, FR-267, FR-269, FR-275). Названия выводятся только
// через textContent (TM-002). Кнопки вкладок не создаются заново: иначе пропадал бы фокус.

function createButton(className, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = className;
  button.addEventListener('click', onClick);
  return button;
}

function createNews(texts) {
  const news = document.createElement('span');
  news.className = 'chat-tab__news';
  const label = document.createElement('span');
  label.className = 'visually-hidden';
  label.textContent = texts.tabNews;
  news.append(label);
  return news;
}

export class ChatTabsView {
  #shown = new Map();
  #addItem = document.createElement('li');
  #bar;
  #list;
  #texts;
  #tabs;
  #actions;

  // actions: { select(tab), close(tab), add() }.
  constructor({ bar, list, texts, tabs, actions }) {
    this.#bar = bar;
    this.#list = list;
    this.#texts = texts;
    this.#tabs = tabs;
    this.#actions = actions;
    const addButton = createButton('chat-tabs__add', actions.add);
    addButton.textContent = '+';
    addButton.setAttribute('aria-label', texts.newChat);
    addButton.title = texts.newChat;
    this.#addItem.append(addButton);
    list.addEventListener('keydown', (event) => this.#onKeydown(event));
  }

  #createItem(tab) {
    const item = document.createElement('li');
    const open = createButton('chat-tab__open', () => this.#actions.select(tab));
    const close = createButton('chat-tab__close', () => this.#actions.close(tab));
    // Язык названия неизвестен, как у сообщения (FR-140).
    const name = document.createElement('span');
    name.lang = '';
    name.dir = 'auto';
    const news = createNews(this.#texts);
    open.append(news, name);
    close.textContent = '×';
    item.append(open, close);
    return { tab, item, open, close, name, news };
  }

  #renderItem({ tab, item, open, close, name, news }) {
    const text = this.#tabs.nameOf(tab, this.#texts);
    const isSelected = tab === this.#tabs.selected;
    item.className = isSelected ? 'chat-tab chat-tab--selected' : 'chat-tab';
    if (isSelected) open.setAttribute('aria-current', 'true');
    else open.removeAttribute('aria-current');
    if (name.textContent !== text) name.textContent = text;
    open.title = text;
    news.hidden = !tab.hasNews;
    close.setAttribute('aria-label', this.#texts.closeChat(text));
  }

  // Стрелки переключают вкладки, когда фокус на одной из них (AC-300).
  #onKeydown(event) {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    const current = [...this.#shown.values()].find(({ open }) => open === event.target);
    if (!step || !current) return;
    const { all } = this.#tabs;
    const next = all[all.indexOf(current.tab) + step];
    if (!next) return;
    event.preventDefault();
    this.#actions.select(next);
    this.focusSelected();
  }

  #removeClosed() {
    for (const [key, { tab, item }] of this.#shown) {
      if (this.#tabs.all.includes(tab)) continue;
      item.remove();
      this.#shown.delete(key);
    }
  }

  render() {
    this.#removeClosed();
    this.#tabs.all.forEach((tab, index) => {
      if (!this.#shown.has(tab.key)) this.#shown.set(tab.key, this.#createItem(tab));
      const entry = this.#shown.get(tab.key);
      this.#renderItem(entry);
      const place = this.#list.children[index] ?? null;
      if (place !== entry.item) this.#list.insertBefore(entry.item, place);
    });
    if (this.#list.lastChild !== this.#addItem) this.#list.append(this.#addItem);
    this.#addItem.hidden = !this.#tabs.canAdd;
  }

  show() {
    this.#bar.hidden = false;
  }

  // Выбранная вкладка видна, даже если полоса прокручена.
  reveal() {
    const { item } = this.#shown.get(this.#tabs.selected.key);
    item.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  focusSelected() {
    this.#shown.get(this.#tabs.selected.key).open.focus();
  }
}
