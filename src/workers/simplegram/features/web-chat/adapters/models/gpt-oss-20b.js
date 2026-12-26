// gpt-oss-20b: модель ответа с рассуждениями (ADR-0015, FR-150…FR-153). Ответ приходит в формате
// chat.completion. Рассуждения (message.reasoning) сознательно не читаются: их нельзя показывать,
// хранить и журналировать.

import searchToolPrompt from '../../../../../../prompts/web-chat/gpt-oss-20b/search-tool.md';
import systemPrompt from '../../../../../../prompts/web-chat/gpt-oss-20b/system.md';
import { commonInput } from './structured-output.js';

// Рассуждения входят в max_tokens: без запаса они отнимали бы место у ответа (FR-152).
const REASONING_TOKENS = 400;

export const GPT_OSS_20B = Object.freeze({
  id: 'gpt-oss-20b',
  name: 'gpt-oss-20b',
  address: '@cf/openai/gpt-oss-20b',
  // $0,20 и $0,30 за миллион токенов по цене $0,011 за 1 000 нейронов.
  neurons: Object.freeze({ input: 18_182, output: 27_273 }),
  // Подсчёт токенизатором Llama 4 меньше факта примерно на 12 % (FR-157).
  exactTokens: false,
  reasoningTokens: REASONING_TOKENS,
  systemPrompt: systemPrompt.trim(),
  searchToolPrompt: searchToolPrompt.trim(),
  buildInput: (request, call) => ({
    ...commonInput(request, { ...call, maxTokens: call.maxTokens + REASONING_TOKENS }),
    reasoning_effort: 'low',
  }),
  readResult: (result) => {
    const message = result?.choices?.[0]?.message;
    return { output: message?.content, toolCalls: message?.tool_calls, usage: result?.usage };
  },
});
