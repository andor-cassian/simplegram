// Тексты агентного цикла (FR-107, FR-113, ADR-0012, п. 3): описание search_history — из контракта
// инструмента, правила ответа с инструментом и указание последнего шага — из промптов. Общие для
// разговора и проверки бюджета при сохранении настроек (FR-110).

import searchHistoryTool from '../../../../../contracts/tools/search-history.tool.json';
import searchFinalPrompt from '../../../../../prompts/web-chat/search-final.md';
import searchToolPrompt from '../../../../../prompts/web-chat/search-tool.md';
import { joinPrompts } from '../application/agent-loop.js';

export const SEARCH_TOOL_NAME = searchHistoryTool.name;

export const TOOL_PROMPTS = Object.freeze({
  toolPrompt: joinPrompts(searchHistoryTool.description, searchToolPrompt.trim()),
  finalPrompt: searchFinalPrompt.trim(),
});

// Системный промпт шага с инструментом: его размер считает и проверка настроек (FR-84, FR-110).
export const withToolPrompt = (system) => joinPrompts(system, TOOL_PROMPTS.toolPrompt);
