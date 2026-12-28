// Разбор шага агентного цикла (FR-111, FR-112, FR-256, FR-257, ADR-0018): окончательный ответ или вызов
// инструмента. Вызов приходит полем tool_calls. Модель иногда пишет его обычным текстом: JSON
// {"name": …, "parameters" | "arguments": …} на весь ответ или [search_documents(query="…")] в любом его
// месте. Это тоже вызов; текст, лишь содержащий такой JSON, — обычный ответ (FM-078).
// Вход инструмента проверяется схемой из контракта (TM-036).

import { chatReplySchema } from '../../../../../contracts/generated/chat-reply.js';
import { searchDocumentsInputSchema } from '../../../../../contracts/generated/search-documents.js';
import { searchHistoryInputSchema } from '../../../../../contracts/generated/search-history.js';
import { parseOutput } from './model-output.js';

export const HISTORY_TOOL = 'search_history';
export const DOCUMENTS_TOOL = 'search_documents';

export const STEP = Object.freeze({
  reply: 'reply',
  search: 'search',
  invalid: 'invalid',
  bad: 'bad',
});

const INPUT_SCHEMA = Object.freeze({
  [HISTORY_TOOL]: searchHistoryInputSchema,
  [DOCUMENTS_TOOL]: searchDocumentsInputSchema,
});
// Имя неизвестного инструмента в тексте для модели — не длиннее этого.
const MAX_NAME_LENGTH = 40;
// Служебные метки Llama вокруг вызова, написанного текстом.
const CALL_MARKS = /<\|python_(?:start|end)\|>/g;

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

function toolRequest(name, args, toolNames) {
  const tool = String(name ?? '').slice(0, MAX_NAME_LENGTH);
  if (!toolNames.includes(name)) {
    const reason = `unknown tool "${tool}", available: ${toolNames.join(', ')}`;
    return { kind: STEP.invalid, tool, reason };
  }
  const input = INPUT_SCHEMA[name].safeParse(typeof args === 'string' ? parseOutput(args) : args);
  if (!input.success || !input.data.query.trim()) {
    return { kind: STEP.invalid, tool, reason: 'query must be a string of 1 to 200 characters' };
  }
  return { kind: STEP.search, tool, query: input.data.query.trim() };
}

// JSON вызова инструмента: объект с именем и аргументами.
const isCall = (value) =>
  isObject(value) &&
  typeof value.name === 'string' &&
  ('parameters' in value || 'arguments' in value);

// Вызов в скобках: [L.search_documents(query="Venator length")], иногда после слов «Let me check.»
// Имя инструмента внутри скобок — уже не ответ посетителю, даже если запрос прочитать не удалось.
const BRACKET_CALL = /\[\s*(?:\w+\.)?(\w+)\(([^\]]*)\)[\s,]*\]/;

function bracketCall(text, toolNames) {
  const [, name, args] = BRACKET_CALL.exec(text) ?? [];
  if (!toolNames.includes(name)) return null;
  const query = /^\s*(?:query\s*=\s*)?(["'])([\s\S]+?)\1\s*$/.exec(args)?.[2];
  return toolRequest(name, { query }, toolNames);
}

function writtenCall(text, toolNames) {
  if (text.startsWith('{') && text.endsWith('}')) {
    const value = parseOutput(text);
    if (isCall(value))
      return toolRequest(value.name, value.parameters ?? value.arguments, toolNames);
  }
  return bracketCall(text, toolNames);
}

const asReply = (value) => {
  const parsed = chatReplySchema.safeParse(value);
  const reply = parsed.success ? parsed.data.reply.trim() : '';
  return reply ? { kind: STEP.reply, reply } : { kind: STEP.bad };
};

// Шаг с инструментами отвечает обычным текстом, но привычный JSON {"reply": …} тоже понятен.
function readToolStep(output, toolNames) {
  if (isCall(output)) {
    return toolRequest(output.name, output.parameters ?? output.arguments, toolNames);
  }
  if (typeof output !== 'string') return asReply(output);
  const text = output.replace(CALL_MARKS, '').trim();
  const call = writtenCall(text, toolNames);
  if (call) return call;
  const json = asReply(text.startsWith('{') ? parseOutput(text) : null);
  return json.kind === STEP.reply ? json : asReply({ reply: text });
}

// Последний шаг — только ответ по схеме ChatReply: вызов в нём выполнить уже нельзя.
function readFinalStep(output) {
  const step = asReply(parseOutput(output));
  return step.kind === STEP.reply && isCall(parseOutput(step.reply)) ? { kind: STEP.bad } : step;
}

// output — ответ Workers AI (объект или строка), toolCalls — поле tool_calls или undefined.
// toolNames — инструменты этого шага; пустой список — последний шаг (FR-111).
// → { kind: 'reply', reply } | { kind: 'search', tool, query } | { kind: 'invalid', tool, reason } |
//   { kind: 'bad' }.
export function parseStep(output, toolCalls, toolNames) {
  const [call] = Array.isArray(toolCalls) ? toolCalls : [];
  if (toolNames.length === 0) return call ? { kind: STEP.bad } : readFinalStep(output);
  if (!call) return readToolStep(output, toolNames);
  const { name, arguments: args } = call.function ?? call;
  return toolRequest(name, args, toolNames);
}
