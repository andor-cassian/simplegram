// Схемы structured output и общие поля запроса к Workers AI — одинаковые для всех моделей ответа
// (ADR-0004, ADR-0015).

import agentStepJsonSchema from '../../../../../../../contracts/llm/agent-step.schema.json';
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
const AGENT_STEP_SCHEMA = withoutDialect(agentStepJsonSchema);

// call: { maxTokens, temperature } — параметры вида вызова.
export const commonInput = ({ kind, messages, withTool }, call) => ({
  messages,
  max_tokens: call.maxTokens,
  temperature: call.temperature,
  response_format: {
    type: 'json_schema',
    json_schema: withTool ? AGENT_STEP_SCHEMA : SCHEMA_BY_KIND[kind],
  },
});
