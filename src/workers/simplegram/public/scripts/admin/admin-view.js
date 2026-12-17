// Отрисовка частей админки, которые не редактируются: параметры только для чтения, журнал
// изменений, оценка стоимости, точность подсчёта токенов. Тексты выводятся только через textContent (TM-021).

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

export function renderReadOnly(list, readOnly, texts) {
  const facts = [
    [texts.readOnly.model, readOnly.model],
    [texts.readOnly.attempts, String(readOnly.attempts)],
    [
      texts.readOnly.timeouts,
      texts.timeouts(
        readOnly.replyTimeoutSeconds,
        readOnly.summaryTimeoutSeconds,
        readOnly.browserTimeoutSeconds,
      ),
    ],
    [
      texts.readOnly.rateLimit,
      texts.rateLimit(readOnly.rateLimitRequests, readOnly.rateLimitPeriodSeconds),
    ],
    [texts.readOnly.history, texts.history(readOnly.historyMaxPairs)],
  ];
  renderFacts(list, facts);
}

// Список «название — значение» в <dl>: параметры только для чтения, точность подсчёта.
export function renderFacts(list, facts) {
  list.replaceChildren(
    ...facts.flatMap(([term, value]) => [
      createElement('dt', 'admin__fact-term', term),
      createElement('dd', 'admin__fact-value', value),
    ]),
  );
}

function renderPromptChange(name, { from, to }, texts) {
  const item = createElement('li', 'admin__change-field');
  const details = createElement('details', 'admin__change-texts');
  details.append(
    createElement('summary', '', texts.showPromptTexts),
    createElement('p', 'admin__change-label', texts.oldText),
    createElement('pre', 'admin__change-text', String(from)),
    createElement('p', 'admin__change-label', texts.newText),
    createElement('pre', 'admin__change-text', String(to)),
  );
  item.append(createElement('span', '', texts.promptChanged(texts.prompts[name])), details);
  return item;
}

function renderFieldChange(change, texts) {
  const [kind, name] = change.field.split('.');
  if (kind === 'prompts') return renderPromptChange(name, change, texts);
  const label = texts.changeLabels[name] ?? name;
  return createElement(
    'li',
    'admin__change-field',
    texts.valueChange(label, change.from, change.to),
  );
}

function renderChange(change, texts) {
  const item = createElement('li', 'admin__change');
  const time = createElement(
    'time',
    'admin__change-time',
    new Date(change.changedAt).toLocaleString(),
  );
  time.dateTime = change.changedAt;
  const fields = createElement('ul', 'admin__change-fields');
  if (change.kind === 'convertedToTokens') {
    fields.append(createElement('li', 'admin__change-field', texts.convertedToTokens));
  }
  fields.append(...change.fields.map((field) => renderFieldChange(field, texts)));
  item.append(
    createElement('span', 'admin__change-version', texts.version(change.version)),
    time,
    fields,
  );
  return item;
}

export function renderChanges({ list, empty }, changes, texts) {
  list.replaceChildren(...changes.map((change) => renderChange(change, texts)));
  empty.hidden = changes.length > 0;
}

export function renderCost(element, cost, texts) {
  element.textContent = texts.cost(cost.neurons, cost.messagesPerDay);
}

// Распределение бюджета (FR-85) и частота сводки (FR-86); без порога — строки частоты нет.
export function renderBudget({ breakdown, frequency }, { budget, foldEvery }, texts) {
  breakdown.textContent = texts.budgetBreakdown(budget);
  frequency.textContent = foldEvery === null ? '' : texts.summaryFrequency(foldEvery);
}
