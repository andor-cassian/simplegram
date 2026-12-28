// Схемы structured output и общие поля запроса к Workers AI — одинаковые для всех моделей ответа
// (ADR-0004, ADR-0015).

import chatReplyJsonSchema from '../../../../../../../contracts/llm/chat-reply.schema.json';
import conversationSummaryJsonSchema from '../../../../../../../contracts/llm/conversation-summary.schema.json';
import pinnedFactsJsonSchema from '../../../../../../../contracts/llm/pinned-facts.schema.json';

// Поле $schema описывает диалект JSON Schema и модели не нужно.
const withoutDialect = (schema) =>
  Object.fromEntries(Object.entries(schema).filter(([key]) => key !== '$schema'));

const SCHEMA_BY_KIND = Object.freeze({
  reply: withoutDialect(chatReplyJsonSchema),
  fold: withoutDialect(conversationSummaryJsonSchema),
  compact: withoutDialect(conversationSummaryJsonSchema),
  extract: withoutDialect(pinnedFactsJsonSchema),
});

// call: { maxTokens, temperature } — параметры вида вызова. tools — инструменты шага (ADR-0018): вместе с
// response_format модель их не вызывает, поэтому на таком шаге ответ приходит обычным текстом.
export const commonInput = ({ kind, messages, tools }, call) => ({
  messages,
  max_tokens: call.maxTokens,
  temperature: call.temperature,
  ...(tools?.length > 0
    ? { tools }
    : { response_format: { type: 'json_schema', json_schema: SCHEMA_BY_KIND[kind] } }),
});
