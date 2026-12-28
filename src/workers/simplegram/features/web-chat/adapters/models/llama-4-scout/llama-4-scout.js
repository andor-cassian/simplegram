// Llama 4 Scout: модель по умолчанию, ведёт и память разговора (ADR-0004, FR-146, FR-149).

import documentsRule from '../../../../../../../prompts/web-chat/llama-4-scout/search-documents.md';
import historyRule from '../../../../../../../prompts/web-chat/llama-4-scout/search-history.md';
import systemPrompt from '../../../../../../../prompts/web-chat/llama-4-scout/system.md';
import { PRICE } from './price.js';
import { commonInput } from '../all-models/structured-output.js';

export const LLAMA_4_SCOUT = Object.freeze({
  id: 'llama-4-scout',
  name: 'Llama 4 Scout',
  shortName: 'Llama 4',
  address: '@cf/meta/llama-4-scout-17b-16e-instruct',
  neurons: PRICE,
  // Параметры ответа по умолчанию (FR-04, NFR-09, NFR-11); тайм-аут 30 с — FR-134.
  replyCall: Object.freeze({ maxTokens: 400, temperature: 0.3, timeoutMs: 30_000 }),
  // Токенизатор чата — её собственный, подсчёт совпадает с usage (NFR-17).
  exactTokens: true,
  reasoningTokens: 0,
  systemPrompt: systemPrompt.trim(),
  toolRules: Object.freeze({
    search_history: historyRule.trim(),
    search_documents: documentsRule.trim(),
  }),
  buildInput: commonInput,
  readResult: (result) => ({
    output: result?.response,
    toolCalls: result?.tool_calls,
    usage: result?.usage,
  }),
});
