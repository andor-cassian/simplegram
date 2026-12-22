// Разбор шага агентного цикла (FR-111, FR-112, ADR-0012, п. 2): окончательный ответ или запрос
// инструмента. Запрос распознаётся в трёх видах: поле action схемы AgentStep, поле tool_calls
// Workers AI и ответ, который целиком является JSON {"name": …, "parameters" | "arguments": …}
// (в response или в reply). Текст, лишь содержащий такой JSON, — обычный ответ (FM-078).
// Вход инструмента проверяется схемой из контракта search-history.tool.json (TM-036).

import { agentStepSchema } from '../../../../../contracts/generated/agent-step.js';
import { chatReplySchema } from '../../../../../contracts/generated/chat-reply.js';
import { searchHistoryInputSchema } from '../../../../../contracts/generated/search-history.js';
import { parseOutput } from './model-output.js';

export const SEARCH_TOOL = 'search_history';

export const STEP = Object.freeze({
  reply: 'reply',
  search: 'search',
  invalid: 'invalid',
  bad: 'bad',
});

// Имя неизвестного инструмента в тексте для модели — не длиннее этого.
const MAX_NAME_LENGTH = 40;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

function toolRequest(name, args) {
  if (name !== SEARCH_TOOL) {
    const shown = String(name ?? '').slice(0, MAX_NAME_LENGTH);
    return { kind: STEP.invalid, reason: `unknown tool "${shown}", only ${SEARCH_TOOL} exists` };
  }
  const input = searchHistoryInputSchema.safeParse(
    typeof args === 'string' ? parseOutput(args) : args,
  );
  if (!input.success || !input.data.query.trim()) {
    return { kind: STEP.invalid, reason: 'query must be a string of 1 to 200 characters' };
  }
  return { kind: STEP.search, query: input.data.query.trim() };
}

// JSON вызова инструмента: объект с именем и аргументами.
const asCall = (value) =>
  isObject(value) &&
  typeof value.name === 'string' &&
  ('parameters' in value || 'arguments' in value)
    ? value
    : null;

// Текст, который целиком является JSON вызова инструмента, или null.
function wholeTextCall(text) {
  const trimmed = text.trim();
  if (!trimmed.startsWith('{') || !trimmed.endsWith('}')) return null;
  return asCall(parseOutput(trimmed));
}

const fromCall = (call) => toolRequest(call.name, call.parameters ?? call.arguments);

function fromReply(reply) {
  if (typeof reply !== 'string' || !reply.trim()) return { kind: STEP.bad };
  const call = wholeTextCall(reply);
  return call ? fromCall(call) : { kind: STEP.reply, reply: reply.trim() };
}

// Шаг с инструментом принимает и ответ по схеме ChatReply: он однозначен.
const STEP_SCHEMA = agentStepSchema.or(chatReplySchema);

function fromOutput(data, toolAllowed) {
  const call = asCall(data);
  if (call) return fromCall(call);
  const parsed = (toolAllowed ? STEP_SCHEMA : chatReplySchema).safeParse(data);
  if (!parsed.success) return { kind: STEP.bad };
  if (parsed.data.action === SEARCH_TOOL) {
    return toolRequest(SEARCH_TOOL, { query: parsed.data.query });
  }
  return fromReply(parsed.data.reply);
}

// Первый запрос в tool_calls: { name, arguments } или { function: { name, arguments } }.
function fromToolCalls(toolCalls) {
  const [call] = toolCalls;
  return toolRequest(
    call?.name ?? call?.function?.name,
    call?.arguments ?? call?.function?.arguments,
  );
}

// output — response Workers AI (объект или строка), toolCalls — поле tool_calls или undefined.
// toolAllowed false — последний шаг: запрос инструмента — ответ не по схеме (FR-111).
// → { kind: 'reply', reply } | { kind: 'search', query } | { kind: 'invalid', reason } | { kind: 'bad' }.
export function parseStep(output, toolCalls, { toolAllowed }) {
  const step =
    Array.isArray(toolCalls) && toolCalls.length > 0
      ? fromToolCalls(toolCalls)
      : fromOutput(parseOutput(output), toolAllowed);
  if (!toolAllowed && step.kind !== STEP.reply) return { kind: STEP.bad };
  return step;
}
