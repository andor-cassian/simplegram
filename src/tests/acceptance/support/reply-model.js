// Помощники приёмочных тестов выбора модели (не тесты). Изменять только по явному запросу инженера (DEV-03).

import { adminState, putSettings } from './admin.js';

export const LLAMA_ID = '@cf/meta/llama-4-scout-17b-16e-instruct';
export const GPT_ID = '@cf/openai/gpt-oss-20b';
export const REASONING = 'SECRET REASONING ABOUT THE VISITOR';

// Ответ gpt-oss-20b: формат chat.completion, рядом с ответом — рассуждения (FR-153).
export const gptCompletion = (content) => ({
  choices: [
    {
      message: { content, reasoning: REASONING, reasoning_content: REASONING },
      finish_reason: 'stop',
    },
  ],
  usage: { prompt_tokens: 45, completion_tokens: 20 },
});
export const gptAnswer = (reply) => gptCompletion(JSON.stringify({ reply }));
// Запрос инструмента — tool_calls в формате chat.completion (ADR-0018).
export const gptSearch = (query) => {
  const completion = gptCompletion(null);
  const call = { name: 'search_history', arguments: JSON.stringify({ query }) };
  completion.choices[0].message.tool_calls = [{ id: 'call_1', type: 'function', function: call }];
  return completion;
};

// Сохраняет включённую модель и правки настроек gpt-oss-20b поверх текущих.
export async function saveModel({ activeModel, values = {}, prompts = {} } = {}) {
  const state = await adminState();
  const own = state.models['gpt-oss-20b'];
  return putSettings({
    version: state.version,
    values: state.values,
    prompts: state.prompts,
    activeModel: activeModel ?? state.activeModel,
    models: {
      'gpt-oss-20b': {
        values: { ...own.values, ...values },
        prompts: { ...own.prompts, ...prompts },
      },
    },
  });
}

export async function useGpt(changes = {}) {
  const response = await saveModel({ activeModel: 'gpt-oss-20b', ...changes });
  if (response.status !== 200) throw new Error(`settings: ${response.status}`);
}

export const modelsOf = (ai) => ai.run.mock.calls.map(([model]) => model);
