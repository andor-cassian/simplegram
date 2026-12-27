// Отрисовка страницы «Statistics». Имена, промпты и ответы — только через textContent (TM-002, AC-244).

import { createItem, joined } from './list-views.js';

const byId = (id) => document.getElementById(id);
const number = (value) => value.toLocaleString('en', { maximumFractionDigits: 2 });
// Дни считаются по UTC, время вызова показано местное (FR-211).
const formatDay = (day) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString('en', { dateStyle: 'medium', timeZone: 'UTC' });
const clock = (iso, style) => new Date(iso).toLocaleTimeString('en', { timeStyle: style });

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function dayDetails(day, limit, texts) {
  return joined(
    texts.neuronsOfLimit(number(day.neurons), number(limit), number((day.neurons / limit) * 100)),
    texts.messageCount(day.messages),
    texts.callCount(day.calls),
    texts.tokens(number(day.inputTokens), number(day.outputTokens)),
    day.callsWithoutUsage > 0 && texts.withoutUsage(day.callsWithoutUsage),
  );
}

export function renderDays({ days, dailyLimitNeurons, resetAt }, texts, onOpen) {
  const items = days.map((day) =>
    createItem({
      title: formatDay(day.day),
      details: dayDetails(day, dailyLimitNeurons, texts),
      onOpen: () => onOpen(day),
    }),
  );
  byId('days-list').replaceChildren(...items);
  byId('days-empty').hidden = days.length > 0;
  byId('days-reset').textContent = texts.resetNote(clock(resetAt, 'short'));
}

export function renderDayHead(day, limit, texts) {
  byId('day-title').textContent = formatDay(day.day);
  byId('day-details').textContent = dayDetails(day, limit, texts);
}

const personName = ({ who, name, email }, texts) =>
  who === 'user' ? joined(name, email) : texts.people[who];

function renderTotals(id, rows) {
  const cells = rows.map(({ label, calls, neurons }) => {
    const row = element('tr');
    const head = element('th', 'stats__name', label);
    head.scope = 'row';
    row.append(head, element('td', '', number(calls)), element('td', '', number(neurons)));
    return row;
  });
  byId(id).replaceChildren(...cells);
}

// body null — день ещё не загружен.
export function renderDay(body, texts, onOpen) {
  byId('day-body').hidden = body === null;
  if (body === null) return;
  renderTotals(
    'kinds',
    body.kinds.map((row) => ({ ...row, label: texts.kinds[row.kind] })),
  );
  renderTotals(
    'people',
    body.people.map((row) => ({ ...row, label: personName(row, texts) })),
  );
  const items = body.calls.map((call) =>
    createItem({
      title: `${texts.kinds[call.kind]} · ${clock(call.at, 'short')}`,
      details: joined(personName(call, texts), callNumbers(call, texts)),
      onOpen: () => onOpen(call),
    }),
  );
  byId('calls-list').replaceChildren(...items);
  byId('calls-more').hidden = body.nextCursor === null;
}

function callNumbers(call, texts) {
  const usage =
    call.neurons === null
      ? texts.noUsage
      : joined(
          texts.tokens(number(call.inputTokens), number(call.outputTokens)),
          texts.neurons(number(call.neurons)),
        );
  return joined(call.model, usage, call.outcome !== 'ok' && texts.outcomes[call.outcome]);
}

export function renderCallHead(call, texts) {
  byId('call-title').textContent = `${texts.kinds[call.kind]} · ${clock(call.at, 'medium')}`;
  byId('call-details').textContent = joined(
    personName(call, texts),
    callNumbers(call, texts),
    texts.seconds(number(call.durationMs / 1000)),
  );
}

// Раскрывающаяся часть: заголовок с числом токенов и тексты.
function createPart(title, texts, { isOpen = false } = {}) {
  const part = element('details', 'stats__part');
  part.open = isOpen;
  part.append(element('summary', 'stats__part-title', title));
  for (const { label, content } of texts) {
    if (label) part.append(element('p', 'stats__role', label));
    part.append(element('pre', 'stats__text', content));
  }
  return part;
}

// call null — ещё не загружен; isGone — текст удалён вместе с чатом (AC-243).
export function renderCall(call, texts, { isGone = false } = {}) {
  byId('call-gone').hidden = !isGone;
  byId('call-body').hidden = call === null;
  if (call === null) return;
  const parts = call.parts.map(({ name, tokens, messages }) =>
    createPart(
      texts.partTitle(texts.parts[name], number(tokens)),
      messages.map(({ role, content }) => ({
        label: messages.length > 1 && texts.roles[role],
        content,
      })),
      { isOpen: name === 'question' },
    ),
  );
  byId('call-sent').replaceChildren(...parts);
  const received =
    call.output === null
      ? element('p', 'chats__details', texts.noOutput)
      : element('pre', 'stats__text', call.output);
  byId('call-received').replaceChildren(received);
}
