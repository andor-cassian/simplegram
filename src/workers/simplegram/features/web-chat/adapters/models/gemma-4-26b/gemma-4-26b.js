// Gemma 4 26B A4B: модель ответа (ADR-0015, FR-263, FR-265). Ответ приходит в формате chat.completion.
// Рассуждения выключены; если модель их всё же пришлёт, они сознательно не читаются: их нельзя
// показывать, хранить и журналировать (FR-153).

import documentsRule from '../../../../../../../prompts/web-chat/gemma-4-26b/search-documents.md';
import historyRule from '../../../../../../../prompts/web-chat/gemma-4-26b/search-history.md';
import systemPrompt from '../../../../../../../prompts/web-chat/gemma-4-26b/system.md';
import { PRICE } from './price.js';
import { commonInput } from '../all-models/structured-output.js';

// Запас на случай, если рассуждения не выключатся: иначе они отнимали бы место у ответа (FR-152).
const REASONING_TOKENS = 400;

// Поля запроса, которые в схеме Gemma называются или устроены иначе, чем у других моделей: предел
// длины — max_completion_tokens, схема ответа лежит внутри json_schema вместе с обязательным именем.
// https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/ (sync-input.json)
function buildInput(request, call) {
  const {
    max_tokens: maxTokens,
    response_format: format,
    ...input
  } = commonInput(request, { ...call, maxTokens: call.maxTokens + REASONING_TOKENS });
  const schema = format && { name: request.kind, schema: format.json_schema };
  return {
    ...input,
    max_completion_tokens: maxTokens,
    ...(schema && { response_format: { type: format.type, json_schema: schema } }),
    chat_template_kwargs: { enable_thinking: false },
  };
}

export const GEMMA_4_26B = Object.freeze({
  id: 'gemma-4-26b',
  name: 'Google Gemma 4 26B',
  shortName: 'Gemma 4',
  address: '@cf/google/gemma-4-26b-a4b-it',
  neurons: PRICE,
  // Параметры ответа по умолчанию (FR-04, NFR-09, NFR-11); тайм-аут 30 с — FR-134.
  replyCall: Object.freeze({ maxTokens: 400, temperature: 0.3, timeoutMs: 30_000 }),
  // Счёт токенизатором Llama 4 для Gemma — приближение (FR-157).
  exactTokens: false,
  reasoningTokens: REASONING_TOKENS,
  systemPrompt: systemPrompt.trim(),
  toolRules: Object.freeze({
    search_history: historyRule.trim(),
    search_documents: documentsRule.trim(),
  }),
  buildInput,
  readResult: (result) => {
    const message = result?.choices?.[0]?.message;
    return { output: message?.content, toolCalls: message?.tool_calls, usage: result?.usage };
  },
});
