// Настройки моделей ответа в админке (docs/specs/reply-model.md, FR-145, FR-159, FR-163, FR-164).
// Поля формы одни на все модели и показывают настройки выбранной. Правки остальных моделей лежат
// здесь, пока их не сохранят. Просмотр модели её не включает: для этого отдельный список.

import { fillValues, readForm, setPrompt } from './admin-form.js';
import { changedNames } from './changed-fields.js';

const OWN_VALUES = ['promptBudgetTokens', 'replyMaxTokens', 'replyTemperature', 'historySearches'];

const ownOf = ({ values, prompts }) => ({
  values: Object.fromEntries(OWN_VALUES.map((name) => [name, values[name]])),
  prompts: { system: prompts.system },
});

const isOwn = (name) =>
  name === 'prompts.system' || OWN_VALUES.includes(name.replace('values.', ''));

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

  // elements: { group, select, active, unsaved, others }.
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
    const { active, unsaved } = this.#elements;
    active.value = this.#active;
    unsaved.textContent =
      this.#active === this.#saved.active
        ? ''
        : this.#texts.activeModelUnsaved(this.nameOf(this.#saved.active));
  }

  #renderOthers(names) {
    const text = names.length > 0 ? this.#texts.otherModelsUnsaved(names) : '';
    if (this.#elements.others.textContent !== text) this.#elements.others.textContent = text;
  }

  #show(id) {
    this.#shown = id;
    this.#elements.select.value = id;
    fillValues(this.#form, this.#drafts[id].values);
    setPrompt(this.#form, 'system', this.#drafts[id].prompts.system);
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
    const { group, select, active } = this.#elements;
    group.hidden = this.#models.length === 0;
    if (group.hidden) return;
    const own = { [this.#defaultId]: ownOf(state), ...state.models };
    this.#saved = { active: state.activeModel, own };
    this.#drafts = { ...own };
    this.#active = state.activeModel;
    for (const list of [select, active]) {
      list.replaceChildren(...this.#models.map(({ id, name }) => new Option(name, id)));
    }
    this.#show(this.shownModel() ? this.#shown : this.#active);
    this.#renderActive();
  }

  select(id) {
    this.#keepShown();
    this.#show(id);
  }

  // Выбрать модель для новых чатов; действует после Save. Показанные настройки не меняются.
  use(id) {
    this.#active = id;
    this.#renderActive();
  }

  resetSystem() {
    setPrompt(this.#form, 'system', this.shownModel().defaults.prompts.system);
  }

  restoreDefaults() {
    this.#drafts = Object.fromEntries(this.#models.map(({ id, defaults }) => [id, defaults]));
    this.#active = this.#defaultId;
    this.#show(this.#shown);
    this.#renderActive();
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

  // Правки, которых нет на сервере (FR-168, FR-169): saved — общие values и prompts с сервера.
  // → { shown: имена изменённых полей на экране, count: число правок во всех моделях }.
  changes(saved) {
    const form = changedNames(readForm(this.#form), saved);
    if (!this.shownModel()) return { shown: form, count: form.length };
    this.#keepShown();
    const { active, own } = this.#saved;
    const byModel = this.#models.map(({ id }) => ({
      id,
      names: changedNames(this.#drafts[id], own[id]),
    }));
    const others = byModel.filter(({ id, names }) => id !== this.#shown && names.length > 0);
    this.#renderOthers(others.map(({ id }) => this.nameOf(id)));
    // Свои поля модели сравниваются с её настройками, а не с общими.
    const shared = form.filter((name) => !isOwn(name));
    if (this.#active !== active) shared.push('activeModel');
    return {
      shown: [...shared, ...byModel.find(({ id }) => id === this.#shown).names],
      count: shared.length + byModel.reduce((sum, { names }) => sum + names.length, 0),
    };
  }

  // Поле из ошибки сервера: показывает модель, которой оно принадлежит, и возвращает имя поля формы.
  reveal(field = '') {
    if (!this.shownModel()) return field;
    const [, id, own] = field.match(/^models\.([^.]+)\.(.+)$/) ?? [];
    const name = own ?? field;
    const target = id ?? (isOwn(name) ? this.#defaultId : this.#shown);
    if (target !== this.#shown) this.select(target);
    return name;
  }
}
