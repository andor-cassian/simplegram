// Обработчик POST /api/v1/messages. Контракт: src/contracts/http/simplegram.openapi.yaml.
// Проверяет ввод, читает действующие настройки (ADR-0006), открывает или создаёт разговор и передаёт
// сообщение в его Durable Object вместе с настройками и функцией «спросить модель» (ADR-0005).
// Лимит сообщения в токенах проверяется здесь, до обращения к разговору (FR-49, ADR-0007).

import {
  idempotencyKeySchema,
  sendMessageRequestSchema,
} from '../../../../../contracts/generated/simplegram.js';
import { readJsonBody } from '../../../../../platform/json-body.js';
import { createProblemResponse } from '../../../../../platform/problem.js';
import { openTokenizer } from '../../../../../platform/tokenizer/open-tokenizer.js';
import { withMessageQuota } from '../../accounts/api/message-quota.js';
import { openDocumentSearch } from '../../documents/adapters/document-search.js';
import { readChatSettings } from '../../settings/adapters/settings-store.js';
import { createConversation, openConversation } from '../adapters/conversation-store.js';
import { modelOrDefault } from '../adapters/models/all-models/model-list.js';
import { pageMessageLength } from '../domain/memory-policy.js';
import { MAX_MESSAGE_LENGTH } from '../domain/message-text.js';
import { startFactsExtraction } from './facts-extraction.js';
import { trackTokenAccuracy } from './token-accuracy-log.js';
import { openRecordedModel, recordReplyCalls } from './recorded-model.js';

export const MAX_BODY_BYTES = 8192;
const lengthDetail = (max) => `Message must contain 1 to ${max} characters.`;
const tokensDetail = (tokens, max) =>
  `Message is too long for the assistant: about ${tokens} tokens, the limit is ${max}. Please shorten it.`;
const CONTRACT_DETAIL =
  'Message text, conversation id and Idempotency-Key must match the API contract.';

// Пробелы по краям удаляются до проверки длины (FR-03), поэтому схема проверяет уже обрезанный текст.
function trimText(body) {
  const isObject = typeof body === 'object' && body !== null && !Array.isArray(body);
  if (!isObject || typeof body.text !== 'string') return body;
  return { ...body, text: body.text.trim() };
}

function readIdempotencyKey(c) {
  const header = c.req.header('Idempotency-Key');
  if (header === undefined) return { key: undefined };
  return idempotencyKeySchema.safeParse(header).success ? { key: header } : { invalid: true };
}

// Поля журнала запроса (OBS-06, FR-27): без текста, ответа, сводки и идентификатора разговора.
function resultLogFields(result) {
  return {
    attempts: result.attempts,
    inputTokens: result.usage?.inputTokens,
    outputTokens: result.usage?.outputTokens,
    memoryStep: result.memoryStep,
    // memoryStep — какое сжатие запланировано после ответа (FR-135, ADR-0013).
    // Причина сжатия и заполнение промпта до сжатия, % бюджета (FR-87, ADR-0010).
    memoryTrigger: result.memoryTrigger,
    promptFillPercent: result.promptFillPercent,
    // Сколько пар окна не вошло в промпт (FR-129, FR-135).
    trimmedPairs: result.trimmedPairs,
    // promptTokens — оценка токенизатором рядом с фактическим inputTokens (FR-52, NFR-17).
    promptTokens: result.promptTokens,
    // Точность подсчёта (FR-75): грубая оценка того же промпта и факт вызова ответа.
    roughTokens: result.roughTokens,
    replyInputTokens: result.replyInputTokens,
    windowSize: result.windowSize,
    windowTokens: result.windowTokens,
    summaryTokens: result.summaryTokens,
    tokenizerExact: result.tokenizerExact,
    // Агентный цикл (FR-124): вызовы ответа, поиски, найденное и его токены; без текстов.
    agentSteps: result.agentSteps,
    toolCalls: result.toolCalls,
    toolHits: result.toolHits,
    toolTokens: result.toolTokens,
    // Чанки документов в промпте и токены найденного до ответа (FR-262).
    documentChunks: result.documentChunks,
    documentsTokens: result.documentsTokens,
    stepsExhausted: result.stepsExhausted,
    // Почему цикл закончился (FR-226).
    stopReason: result.stopReason,
    // Блок закреплённых фактов (FR-105): число фактов и токены, без текстов.
    pinnedFacts: result.pinnedFacts,
    pinnedFactsTokens: result.pinnedFactsTokens,
    replayed: result.replayed,
    failedCall: result.kind,
  };
}

const OUTCOME_BY_STATUS = {
  ok: 'ok',
  not_found: 'not_found',
  invalid: 'invalid',
  bad_output: 'bad_output',
  daily_limit: 'daily_limit',
  chat_limit: 'chat_limit',
};

// Длина вопроса (FR-49): в токенах; без токенизатора — в символах по лимиту страницы (FR-53).
// Возвращает текст ошибки или null.
function messageLengthProblem(text, policy, tokenizer) {
  if (!tokenizer.exact) {
    const maxLength = pageMessageLength(policy);
    return text.length > maxLength ? lengthDetail(maxLength) : null;
  }
  const tokens = tokenizer.count(text);
  if (!tokenizer.exact) return messageLengthProblem(text, policy, tokenizer);
  return tokens > policy.maxMessageTokens ? tokensDetail(tokens, policy.maxMessageTokens) : null;
}

// Дневной лимит (FR-189): resetAt — для текста на странице, Retry-After — то же в секундах.
function dailyLimitProblem({ resetAt }) {
  const seconds = Math.max(1, Math.ceil((Date.parse(resetAt) - Date.now()) / 1000));
  return createProblemResponse(429, 'DAILY_LIMIT_REACHED', undefined, {
    headers: { 'Retry-After': String(seconds) },
    extensions: { resetAt },
  });
}

function responseFor(c, result, conversationId) {
  if (result.status === 'ok') {
    const model = modelOrDefault(result.model).name;
    return c.json({ reply: result.reply, conversationId, model });
  }
  if (result.status === 'not_found') return createProblemResponse(404, 'CONVERSATION_NOT_FOUND');
  if (result.status === 'daily_limit') return dailyLimitProblem(result);
  if (result.status === 'chat_limit') return createProblemResponse(409, 'CHAT_LIMIT_REACHED');
  if (result.status === 'invalid')
    return createProblemResponse(400, 'VALIDATION_ERROR', lengthDetail(MAX_MESSAGE_LENGTH));
  if (result.status === 'bad_output') return createProblemResponse(502, 'MODEL_BAD_OUTPUT');
  return createProblemResponse(503, 'MODEL_UNAVAILABLE');
}

// Тело и заголовки запроса по контракту: { problem } или { text, conversationId, idempotencyKey }.
async function readMessageRequest(c) {
  const { body, problem } = await readJsonBody(c, MAX_BODY_BYTES);
  if (problem) return { problem };
  const parsed = sendMessageRequestSchema.safeParse(trimText(body));
  const idempotency = readIdempotencyKey(c);
  if (!parsed.success || idempotency.invalid) {
    return { problem: createProblemResponse(400, 'VALIDATION_ERROR', CONTRACT_DETAIL) };
  }
  return { ...parsed.data, idempotencyKey: idempotency.key };
}

function rejectTooLong(c, text, detail) {
  c.set('logFields', { ...c.get('logFields'), textLength: text.length, outcome: 'invalid' });
  return createProblemResponse(400, 'VALIDATION_ERROR', detail);
}

export async function sendMessage(c) {
  const { problem, text, conversationId, idempotencyKey } = await readMessageRequest(c);
  if (problem) return problem;

  const namespace = c.env.CONVERSATIONS;
  const conversation = conversationId
    ? openConversation(namespace, conversationId)
    : createConversation(namespace);
  if (!conversation) return createProblemResponse(404, 'CONVERSATION_NOT_FOUND');

  const settings = await readChatSettings(c.env, c.get('requestId'));
  const { modelConfig, ...chat } = settings.chat;
  const tokenizer = openTokenizer({ requestId: c.get('requestId') });
  const tooLong = messageLengthProblem(text, chat.policy, tokenizer);
  if (tooLong) return rejectTooLong(c, text, tooLong);
  const startedAt = Date.now();
  const { stub } = conversation;
  const { askModel, recorder } = openRecordedModel(c, conversation, modelConfig);
  const searchDocuments = openDocumentSearch(c.env, c.get('requestId'), recorder.addSearch);
  const message = {
    text,
    idempotencyKey,
    isNew: conversation.isNew,
    ...chat,
    requestId: c.get('requestId'),
    sub: c.get('user').sub,
  };
  const result = await withMessageQuota(c, conversation, {
    retentionDays: chat.policy.retentionDays,
    send: () => stub.sendMessage(message, askModel, searchDocuments),
    findSaved: () => stub.findSavedReply(message),
    discard: () => stub.remove(chat.policy),
  });

  c.set('logFields', {
    ...c.get('logFields'),
    ...resultLogFields(result),
    textLength: text.length,
    // Время подсчёта токенов в воркере и в объекте разговора (FR-52).
    tokenizeMs: tokenizer.elapsedMs() + (result.tokenizeMs ?? 0),
    model: modelOrDefault(result.model).address,
    modelMs: Date.now() - startedAt,
    settingsVersion: settings.version,
    settingsMs: settings.settingsMs,
    outcome: OUTCOME_BY_STATUS[result.status] ?? result.reason,
  });
  await recordReplyCalls(c, recorder, { isNew: conversation.isNew, status: result.status });
  if (result.status === 'ok' && !result.replayed) {
    await afterReply(c, { result, stub, settings: settings.chat, askModel, recorder });
  }
  return responseFor(c, result, conversation.conversationId);
}

// Работа после нового ответа: образец точности подсчёта токенов и извлечение фактов.
async function afterReply(c, { result, stub, settings, askModel, recorder }) {
  const { policy, prompts } = settings;
  // Без ExecutionContext (тесты) запись образца выполняется до ответа, иначе — после (FR-77).
  // Другую модель токенизатор Llama 4 считает приближённо: её образцы исказили бы сводку (FR-157).
  if (modelOrDefault(result.model).exactTokens) {
    await trackTokenAccuracy(c, result, policy.driftWarningPercent);
  }
  // Факты из этой пары — в фоне после ответа (FR-96).
  startFactsExtraction(
    c,
    stub,
    { sequence: result.sequence, policy, prompts, requestId: c.get('requestId') },
    { askModel, onFinished: () => recorder.flush({ wasSaved: true }) },
  );
}
