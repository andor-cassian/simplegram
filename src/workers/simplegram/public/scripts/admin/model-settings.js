// Настройки моделей ответа в админке (docs/specs/reply-model.md, FR-145, FR-159, FR-163, FR-164).
// Поля формы одни на все модели и показывают настройки выбранной. Правки остальных моделей лежат
// здесь, пока их не сохранят. Просмотр модели её не включает: для этого отдельная кнопка.

import { fillValues, readForm, setPrompt } from './admin-form.js';

const OWN_VALUES = ['promptBudgetTokens', 'replyMaxTokens', 'replyTemperature', 'historySearches'];

const ownOf = ({ values, prompts }) => ({
  values: Object.fromEntries(OWN_VALUES.map((name) => [name, values[name]])),
  prompts: { system: prompts.system },
});

const isSame = (a, b) =>
  a.prompts.system === b.prompts.system &&
  OWN_VALUES.every((name) => a.values[name] === b.values[name]);

// Сервер старше версии 3.7.0 моделей не присылает: блок скрыт, а форма работает как раньше.
export class ModelSettings {
  #form;
  #elements;
  #texts;
  #models = [];
  #drafts = {};
  #saved = {};
  #shown = null;
  #active = null;

  // elements: { group, select, active, use }.
  constructor(form, elements, texts) {
    this.#form = form;
    this.#elements = elements;
    this.#texts = texts;
  }

  // Настройки этой модели лежат в общих values и prompts; сервер присылает её первой.
  get #defaultId() {
    return this.#models[0]?.id;
  }

  #modelById(id) {
    return this.#models.find((model) => model.id === id);
  }

  #keepShown() {
    this.#drafts[this.#shown] = ownOf(readForm(this.#form));
  }

  #renderActive() {
    const { active, use } = this.#elements;
    active.textContent = this.#texts.activeModel(this.nameOf(this.#active));
    use.textContent = this.#texts.useModel(this.nameOf(this.#shown));
    use.disabled = this.#shown === this.#active;
  }

  #show(id) {
    this.#shown = id;
    this.#elements.select.value = id;
    fillValues(this.#form, this.#drafts[id].values);
    setPrompt(this.#form, 'system', this.#drafts[id].prompts.system);
    this.#renderActive();
  }

  nameOf(id) {
    return this.#modelById(id)?.name ?? id;
  }

  shownModel() {
    return this.#modelById(this.#shown);
  }

  // Состояние с сервера. Показанная модель остаётся прежней и после Save.
  load(state) {
    this.#models = state.replyModels ?? [];
    const { group, select } = this.#elements;
    group.hidden = this.#models.length === 0;
    if (group.hidden) return;
    const own = { [this.#defaultId]: ownOf(state), ...state.models };
    this.#saved = { active: state.activeModel, own };
    this.#drafts = { ...own };
    this.#active = state.activeModel;
    select.replaceChildren(...this.#models.map(({ id, name }) => new Option(name, id)));
    this.#show(this.shownModel() ? this.#shown : this.#active);
  }

  select(id) {
    this.#keepShown();
    this.#show(id);
  }

  // Включить показанную модель для новых чатов; действует после Save.
  use() {
    this.#active = this.#shown;
    this.#renderActive();
  }

  resetSystem() {
    setPrompt(this.#form, 'system', this.shownModel().defaults.prompts.system);
  }

  restoreDefaults() {
    this.#drafts = Object.fromEntries(this.#models.map(({ id, defaults }) => [id, defaults]));
    this.#active = this.#defaultId;
    this.#show(this.#shown);
  }

  // Форма для сохранения: общие поля, настройки модели по умолчанию на прежнем месте и остальные.
  read() {
    const { values, prompts } = readForm(this.#form);
    if (!this.shownModel()) return { values, prompts };
    this.#keepShown();
    const { [this.#defaultId]: base, ...models } = this.#drafts;
    return {
      values: { ...values, ...base.values },
      prompts: { ...prompts, ...base.prompts },
      activeModel: this.#active,
      models,
    };
  }

  hasChanges() {
    if (!this.shownModel()) return false;
    this.#keepShown();
    const { active, own } = this.#saved;
    return (
      this.#active !== active || !Object.keys(own).every((id) => isSame(this.#drafts[id], own[id]))
    );
  }

  // Поле из ошибки сервера: показывает модель, которой оно принадлежит, и возвращает имя поля формы.
  reveal(field = '') {
    if (!this.shownModel()) return field;
    const [, id, own] = field.match(/^models\.([^.]+)\.(.+)$/) ?? [];
    const name = own ?? field;
    const isOwn = name === 'prompts.system' || OWN_VALUES.includes(name.replace('values.', ''));
    const target = id ?? (isOwn ? this.#defaultId : this.#shown);
    if (target !== this.#shown) this.select(target);
    return name;
  }
}
