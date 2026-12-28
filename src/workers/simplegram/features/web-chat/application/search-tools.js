// Инструменты агента (ADR-0018, FR-256, FR-258): search_history и search_documents. У каждого свой
// бюджет результатов, а лимит вызовов, срок и бюджет сообщения — общие, их считает agent-loop.js.
//
// Инструмент: { name, budget, terms(query), search(query, terms) → записи с tokens,
//   content(records, emptyText?) → текст результата, hits(records) → { facts, pairs, documentChunks } }.

import { messageTokens } from '../domain/conversation-context.js';
import { DOCUMENTS_RESULT, documentsContent, searchText } from '../domain/document-recall.js';
import {
  SEARCH_RESULT,
  countRecall,
  searchResultContent,
  searchTerms,
  selectRecords,
} from '../domain/memory-recall.js';
import { DOCUMENTS_TOOL, HISTORY_TOOL, STEP } from './agent-step.js';

export const REPEATED = 'repeated';

export const historyTool = ({ searchHistory, budget, windowSize, excludeFactIds }) => ({
  name: HISTORY_TOOL,
  budget,
  terms: searchTerms,
  search: async (_query, terms) => {
    const hits = await searchHistory(terms, { windowSize });
    return hits.filter((hit) => !(hit.source === 'fact' && excludeFactIds.has(hit.id)));
  },
  content: (records, emptyText = SEARCH_RESULT.noMatches) =>
    searchResultContent(records, emptyText),
  hits: (records) => ({
    facts: countRecall(records, 'fact'),
    pairs: countRecall(records, 'pair'),
    documentChunks: 0,
  }),
});

// shownIds — чанки, которые модель уже видит в этом сообщении: второй раз они не нужны.
export const documentsTool = ({ searchDocuments, budget, shownIds }) => ({
  name: DOCUMENTS_TOOL,
  budget,
  terms: (query) => query.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [],
  search: async (query) => {
    const { status, chunks } = await searchDocuments(query);
    if (status === 'failed') throw new Error('Document search failed');
    return chunks.filter(({ id }) => !shownIds.has(id));
  },
  content: (records, emptyText = DOCUMENTS_RESULT.noMatches) =>
    documentsContent(records, emptyText),
  hits: (records) => {
    for (const { id } of records) shownIds.add(id);
    return { facts: 0, pairs: 0, documentChunks: records.length };
  },
});

// Вызов инструмента и его результат в виде, который понимает модель: результат связан с вызовом
// идентификатором (FR-256).
export function toolMessages(step, content, number) {
  const id = `call_${number}`;
  const args = step.kind === STEP.search ? { query: step.query } : {};
  return [
    {
      role: 'assistant',
      content: '',
      tool_calls: [
        { id, type: 'function', function: { name: step.tool, arguments: JSON.stringify(args) } },
      ],
    },
    { role: 'tool', tool_call_id: id, content },
  ];
}

const tokensOf = (messages, count) =>
  messages.reduce((total, message) => total + messageTokens(count, message), 0);

// Токены вызова с коротким запросом и пустым результатом.
export function emptyResultTokens(tool, count) {
  const step = { kind: STEP.search, tool: tool.name, query: 'a few keywords' };
  return tokensOf(toolMessages(step, tool.content([]), 1), count);
}

// Найденное в пределах бюджета инструмента вместе с вызовом и обёрткой (FR-110, FM-072).
function fitResult(tool, found, step, { number, count }) {
  const build = (records) => {
    const messages = toolMessages(step, tool.content(records), number);
    return { records, messages, tokens: tokensOf(messages, count) };
  };
  const records = selectRecords(found, tool.budget - build([]).tokens);
  let result = build(records);
  while (result.tokens > tool.budget && records.length > 0) {
    records.pop();
    result = build(records);
  }
  return result;
}

// Выполнить вызов: { messages, tokens, hits, report, durationMs, errorName? }. report — для журнала,
// без текстов. seen — слова прежних запросов (FR-225).
export async function runTool(step, tools, { seen, number, count }) {
  const tool = tools.find(({ name }) => name === step.tool) ?? tools[0];
  const startedAt = Date.now();
  const special = (text, outcome, terms = 0) => {
    const messages = toolMessages(step, tool.content([], text), number);
    const tokens = tokensOf(messages, count);
    return { tool, messages, tokens, report: { terms, hits: 0, tokens, outcome } };
  };
  if (step.kind === STEP.invalid) return special(`Invalid call: ${step.reason}.`, 'invalid');
  const terms = tool.terms(step.query);
  if (terms.length === 0) return special(SEARCH_RESULT.noTerms, 'no_terms');
  const key = `${tool.name} ${[...terms].sort().join(' ')}`;
  if (seen.has(key)) return special(SEARCH_RESULT.repeated, REPEATED, terms.length);
  seen.add(key);
  let found;
  try {
    found = await tool.search(step.query, terms);
  } catch (error) {
    const failed = special(SEARCH_RESULT.unavailable, 'failed', terms.length);
    return { ...failed, errorName: error?.name ?? 'Error' };
  }
  const { records, messages, tokens } = fitResult(tool, found, step, { number, count });
  return {
    tool,
    messages,
    tokens,
    hits: tool.hits(records),
    report: { terms: terms.length, hits: records.length, tokens, outcome: 'ok' },
    durationMs: Date.now() - startedAt,
  };
}

// Поиск по документам до ответа (FR-255). Без документов или с documentTokens 0 его нет.
export async function findDocuments(question, window, policy, searchDocuments) {
  if (!searchDocuments || !policy.documentTokens) return { isAvailable: false, chunks: [] };
  const { status, chunks } = await searchDocuments(searchText(question, window));
  return { isAvailable: status === 'ok', chunks };
}
