// Тексты агентного цикла (FR-107, FR-113, FR-256, ADR-0018): описания инструментов для поля tools — из
// контрактов, правила их вызова и указание последнего шага — из промптов. Общие для разговора и
// проверки бюджета при сохранении настроек (FR-110). Правила у каждой модели свои (FR-165).

import searchDocumentsTool from '../../../../../contracts/tools/search-documents.tool.json';
import searchHistoryTool from '../../../../../contracts/tools/search-history.tool.json';
import searchFinalPrompt from '../../../../../prompts/web-chat/all-models/search-final.md';
import { joinPrompts } from '../application/agent-loop.js';
import { DEFAULT_MODEL } from './models/all-models/model-list.js';

// Описание для модели: только то, что ей нужно для вызова.
const toDefinition = ({ name, description, input }) => ({
  type: 'function',
  function: {
    name,
    description,
    parameters: {
      type: 'object',
      properties: { query: { type: 'string', description: 'A few keywords' } },
      required: input.required,
    },
  },
});

const TOOL_DEFINITIONS = Object.freeze({
  [searchHistoryTool.name]: toDefinition(searchHistoryTool),
  [searchDocumentsTool.name]: toDefinition(searchDocumentsTool),
});

export const toolPromptsOf = (model) => ({
  toolDefinitions: TOOL_DEFINITIONS,
  toolRules: model.toolRules,
  finalPrompt: searchFinalPrompt.trim(),
});

// Системный промпт вместе с search_history: его размер считает правило порога сжатия (FR-84, FR-110).
// Документы, их правила и инструмент в порог не входят: сжатие разговора их не уменьшит (FR-259).
export function withToolPrompt(system, values, model = DEFAULT_MODEL) {
  if (values.historySearches === 0 || values.recallTokens === 0) return system;
  const { name } = searchHistoryTool;
  return joinPrompts(system, model.toolRules[name], JSON.stringify([TOOL_DEFINITIONS[name]]));
}
