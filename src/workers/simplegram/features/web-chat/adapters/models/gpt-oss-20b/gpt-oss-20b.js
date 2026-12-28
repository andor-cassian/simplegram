// gpt-oss-20b: модель ответа с рассуждениями (ADR-0015, FR-150…FR-153). Ответ приходит в формате
// chat.completion. Рассуждения (message.reasoning) сознательно не читаются: их нельзя показывать,
// хранить и журналировать.

import documentsRule from '../../../../../../../prompts/web-chat/gpt-oss-20b/search-documents.md';
import historyRule from '../../../../../../../prompts/web-chat/gpt-oss-20b/search-history.md';
import systemPrompt from '../../../../../../../prompts/web-chat/gpt-oss-20b/system.md';
import { PRICE } from './price.js';
import { commonInput } from '../all-models/structured-output.js';

// Рассуждения входят в max_tokens: без запаса они отнимали бы место у ответа (FR-152).
const REASONING_TOKENS = 400;

export const GPT_OSS_20B = Object.freeze({
  id: 'gpt-oss-20b',
  name: 'OpenAI GPT-OSS 20B',
  shortName: 'GPT-OSS',
  address: '@cf/openai/gpt-oss-20b',
  neurons: PRICE,
  // Параметры ответа по умолчанию (FR-04, NFR-09, NFR-11); тайм-аут 30 с — FR-134.
  replyCall: Object.freeze({ maxTokens: 400, temperature: 0.3, timeoutMs: 30_000 }),
  // Подсчёт токенизатором Llama 4 меньше факта примерно на 12 % (FR-157).
  exactTokens: false,
  reasoningTokens: REASONING_TOKENS,
  systemPrompt: systemPrompt.trim(),
  toolRules: Object.freeze({
    search_history: historyRule.trim(),
    search_documents: documentsRule.trim(),
  }),
  buildInput: (request, call) => ({
    ...commonInput(request, { ...call, maxTokens: call.maxTokens + REASONING_TOKENS }),
    reasoning_effort: 'low',
  }),
  readResult: (result) => {
    const message = result?.choices?.[0]?.message;
    return { output: message?.content, toolCalls: message?.tool_calls, usage: result?.usage };
  },
});
