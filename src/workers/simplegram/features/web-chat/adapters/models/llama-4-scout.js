// Llama 4 Scout: модель по умолчанию, ведёт и память разговора (ADR-0004, FR-146, FR-149).

import searchToolPrompt from '../../../../../../prompts/web-chat/llama-4-scout/search-tool.md';
import systemPrompt from '../../../../../../prompts/web-chat/llama-4-scout/system.md';
import { commonInput } from './structured-output.js';

export const LLAMA_4_SCOUT = Object.freeze({
  id: 'llama-4-scout',
  name: 'Llama 4 Scout',
  address: '@cf/meta/llama-4-scout-17b-16e-instruct',
  // Нейронов за миллион токенов (ADR-0004).
  neurons: Object.freeze({ input: 24_545, output: 77_273 }),
  // Токенизатор чата — её собственный, подсчёт совпадает с usage (NFR-17).
  exactTokens: true,
  reasoningTokens: 0,
  systemPrompt: systemPrompt.trim(),
  searchToolPrompt: searchToolPrompt.trim(),
  buildInput: commonInput,
  // tool_calls — запасной путь разбора шага (FR-111): с response_format модель его не заполняет.
  readResult: (result) => ({
    output: result?.response,
    toolCalls: result?.tool_calls,
    usage: result?.usage,
  }),
});
