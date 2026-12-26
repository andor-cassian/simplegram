// Тексты агентного цикла (FR-107, FR-113, ADR-0012, п. 3): описание search_history — из контракта
// инструмента, правила ответа с инструментом и указание последнего шага — из промптов. Общие для
// разговора и проверки бюджета при сохранении настроек (FR-110). Правило поиска у каждой модели своё
// (FR-165), описание инструмента и указание последнего шага общие.

import searchHistoryTool from '../../../../../contracts/tools/search-history.tool.json';
import searchFinalPrompt from '../../../../../prompts/web-chat/all-models/search-final.md';
import { joinPrompts } from '../application/agent-loop.js';
import { DEFAULT_MODEL } from './models/all-models/model-list.js';

export const SEARCH_TOOL_NAME = searchHistoryTool.name;

export const toolPromptsOf = (model) => ({
  toolPrompt: joinPrompts(searchHistoryTool.description, model.searchToolPrompt),
  finalPrompt: searchFinalPrompt.trim(),
});

// Системный промпт шага с инструментом: его размер считает и проверка настроек (FR-84, FR-110).
export const withToolPrompt = (system, model = DEFAULT_MODEL) =>
  joinPrompts(system, toolPromptsOf(model).toolPrompt);
