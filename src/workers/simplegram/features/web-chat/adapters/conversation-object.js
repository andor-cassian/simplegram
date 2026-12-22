// Durable Object «Разговор»: один объект на разговор, хранилище SQLite (ADR-0005, FR-06).
// Хранит сводку, окно, протокол всех пар и факты долговременной памяти (этап 6, ADR-0008);
// выстраивает сообщения разговора в очередь; удаляет разговор через срок хранения из настроек
// после последнего сообщения. SQL — в conversation-tables.js.
//
// Этап 9 (ADR-0011): закреплённые факты — в каждом промпте ответа; после ответа воркер отдельным
// вызовом extractFacts извлекает новые факты из пары, вне очереди сообщений (FM-054).
// Этап 10 (ADR-0012): модель ответа ищет в памяти разговора инструментом search_history; поиск
// выполняет этот объект и только по своим таблицам (TM-036). У пары и факта — время (FR-119).
//
// Модель объект не вызывает сам: функцию «спросить модель» передаёт воркер по RPC вместе
// с сообщением (ADR-0005, п. 7). Политику памяти и промпты воркер тоже передаёт с сообщением —
// это действующие настройки из админки (ADR-0006); без них — значения по умолчанию.
// Окно и сводка хранятся вместе с числом токенов, посчитанным один раз (FR-46, ADR-0007).
// По RPC теряются классы ошибок, поэтому методы возвращают результат данными:
// { status: 'ok' | 'not_found' | 'invalid' | 'model_unavailable' | 'bad_output', … }.

import { DurableObject } from 'cloudflare:workers';
import compactPrompt from '../../../../../prompts/web-chat/compact.md';
import extractPrompt from '../../../../../prompts/web-chat/extract-facts.md';
import summarizePrompt from '../../../../../prompts/web-chat/summarize.md';
import systemPrompt from '../../../../../prompts/web-chat/system.md';
import { logEvent } from '../../../../../platform/logger.js';
import { openTokenizer } from '../../../../../platform/tokenizer/open-tokenizer.js';
import { extractFacts } from '../application/extract-facts.js';
import { ModelBadOutputError, ModelUnavailableError } from '../application/model-errors.js';
import { replyInConversation } from '../application/reply-in-conversation.js';
import { windowTokens } from '../domain/conversation-context.js';
import { MEMORY_POLICY, retentionMs } from '../domain/memory-policy.js';
import { matchExpression } from '../domain/memory-recall.js';
import { InvalidMessageTextError } from '../domain/message-text.js';
import { ConversationTables } from './conversation-tables.js';
import { MODEL_CONFIG } from './model-config.js';
import { SEARCH_TOOL_NAME, TOOL_PROMPTS } from './tool-prompts.js';

const PROMPTS = Object.freeze({
  system: systemPrompt,
  summarize: summarizePrompt,
  compact: compactPrompt,
  extract: extractPrompt,
});

// Шаги поиска в журнал: только числа (FR-124, FM-077).
function logToolCalls(calls, requestId) {
  for (const { errorName, ...call } of calls) {
    logEvent('info', 'tool.called', { requestId, tool: SEARCH_TOOL_NAME, ...call });
    if (errorName) logEvent('warn', 'tool.failed', { requestId, step: call.step, errorName });
  }
}

function failureFrom(error) {
  const details = { kind: error.kind, usage: error.usage };
  if (error instanceof ModelUnavailableError) {
    return { status: 'model_unavailable', reason: error.reason, ...details };
  }
  if (error instanceof ModelBadOutputError) {
    return { status: 'bad_output', attempts: error.attempts, ...details };
  }
  if (error instanceof InvalidMessageTextError) return { status: 'invalid' };
  throw error;
}

export class Conversation extends DurableObject {
  #queue = Promise.resolve();
  #tables = new ConversationTables(this.ctx.storage);

  // Запросы, меняющие разговор, выполняются строго по одному, включая вызовы модели
  // (FR-25, TM-013): иначе во время ожидания модели второй запрос прочитал бы старое окно.
  #serialize(task) {
    const run = this.#queue.then(task, task);
    this.#queue = run.catch(() => {});
    return run;
  }

  // Состояние разговора { meta, window } или null. Истёкший разговор удаляется на месте, даже
  // если будильник не сработал (FM-009): просроченные данные не показываются и не используются.
  async #load(policy, requestId) {
    const { state, migratedPairs } = await this.#tables.load();
    if (migratedPairs !== undefined) {
      logEvent('info', 'conversation.migrated', { requestId, pairs: migratedPairs });
    }
    if (!state) return null;
    if (Date.now() - state.meta.lastMessageAt < retentionMs(policy)) return state;
    await this.#erase('conversation.expired');
    return null;
  }

  // deleteAll удаляет и таблицы SQLite: пары, факты, индекс и состояние (FR-68).
  async #erase(event) {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    this.#tables.forget();
    logEvent('info', event);
  }

  // Пара, окно, сводка и метаданные записываются одной транзакцией (FR-60, FM-008).
  // Возвращает номер сохранённой пары — по ней потом извлекаются факты (FR-96).
  async #save(state, result, idempotencyKey, policy) {
    const now = Date.now();
    const sequence = state?.meta.nextSequence ?? 0;
    const { text, reply, tokens } = result.window.at(-1);
    const createdAt = new Date(now).toISOString();
    this.#tables.saveMessage({
      meta: {
        lastMessageAt: now,
        summary: result.summary,
        summaryTokens: result.summaryTokens,
        nextSequence: sequence + 1,
      },
      window: result.window,
      pair: { seq: sequence, text, reply, tokens, key: idempotencyKey, createdAt },
    });
    await this.ctx.storage.setAlarm(now + retentionMs(policy));
    return sequence;
  }

  // Повтор с тем же Idempotency-Key возвращает сохранённый ответ без вызова модели (CON-07, FM-012).
  #replayed(state, idempotencyKey) {
    if (!state || !idempotencyKey) return null;
    const savedReply = this.#tables.findReplyByKey(idempotencyKey);
    return savedReply ? { status: 'ok', reply: savedReply, replayed: true } : null;
  }

  // Поиск search_history вне окна (FR-108): окно — последние пары протокола.
  #searchFor(state) {
    const nextSequence = state?.meta.nextSequence ?? 0;
    return async (terms, { windowSize }) =>
      this.#tables.search(matchExpression(terms), nextSequence - windowSize);
  }

  async #answer(state, { text, idempotencyKey, policy, prompts, requestId }, askModel) {
    const tokenizer = openTokenizer({ requestId });
    // summaryTokens нет у разговоров до этапа 5 — тогда сводка досчитывается (FR-47).
    const conversation = {
      summary: state?.meta.summary ?? '',
      summaryTokens: state?.meta.summaryTokens,
      window: state?.window ?? [],
      facts: this.#tables.activeFacts(),
    };
    const result = await replyInConversation(conversation, text, {
      askModel,
      tokenizer,
      prompts,
      policy,
      attempts: MODEL_CONFIG.attempts,
      searchHistory: this.#searchFor(state),
      ...TOOL_PROMPTS,
    });
    logToolCalls(result.toolCalls, requestId);
    const sequence = await this.#save(state, result, idempotencyKey, policy);
    return {
      status: 'ok',
      reply: result.reply,
      sequence,
      memoryStep: result.step,
      memoryTrigger: result.memoryTrigger,
      promptFillPercent: result.promptFillPercent,
      attempts: result.attempts,
      usage: result.usage,
      textLength: result.textLength,
      promptTokens: result.promptTokens,
      roughTokens: result.roughTokens,
      replyInputTokens: result.replyInputTokens,
      windowSize: result.window.length,
      // В запасном режиме числа токенов не сохраняются (AUD-2026-004).
      windowTokens: tokenizer.exact ? windowTokens(result.window) : undefined,
      summaryTokens: result.summaryTokens,
      tokenizeMs: tokenizer.elapsedMs(),
      tokenizerExact: tokenizer.exact,
      ...result.agent,
      pinnedFacts: result.pinnedFacts,
      pinnedFactsTokens: result.pinnedFactsTokens,
    };
  }

  async #reply(message, askModel) {
    const state = await this.#load(message.policy, message.requestId);
    if (!state && !message.isNew) return { status: 'not_found' };
    const replayed = this.#replayed(state, message.idempotencyKey);
    if (replayed) return replayed;
    try {
      return await this.#answer(state, message, askModel);
    } catch (error) {
      return failureFrom(error);
    }
  }

  // RPC: сообщение в разговор. isNew — разговор только что создан воркером (FR-16);
  // для неизвестного разговора без isNew ничего не создаётся (TM-011, TM-012).
  // message: { text, idempotencyKey, isNew, policy?, prompts?, requestId? }.
  sendMessage(message, askModel) {
    const withSettings = { policy: MEMORY_POLICY, prompts: PROMPTS, ...message };
    return this.#serialize(() => this.#reply(withSettings, askModel));
  }

  // RPC: извлечь факты из пары sequence (FR-96…FR-100). Вне очереди сообщений: следующее сообщение
  // не ждёт вызова модели (FM-054); итог пишется одной транзакцией, повторы отсекает хранилище
  // (FM-055). Разговор удалён или истёк — { status: 'not_found' }.
  // message: { sequence, policy?, prompts?, requestId? }.
  async extractFacts(message, askModel) {
    const { sequence, policy, prompts, requestId } = {
      policy: MEMORY_POLICY,
      prompts: PROMPTS,
      ...message,
    };
    const state = await this.#load(policy, requestId);
    const pair = state ? this.#tables.pairAt(sequence) : null;
    if (!pair) return { status: 'not_found' };
    const facts = this.#tables.activeFacts();
    const result = await extractFacts(
      { facts, pair },
      {
        askModel,
        extractPrompt: prompts.extract ?? PROMPTS.extract,
        tokenizer: openTokenizer({ requestId }),
      },
    );
    if (result.status !== 'ok') return result;
    const saved = this.#tables.saveFacts({
      facts: result.facts,
      outdated: result.outdated,
      sequence,
      createdAt: new Date().toISOString(),
    });
    // Наружу — только числа для журнала, без текстов фактов (FR-105).
    return { status: 'ok', ...saved, rejected: result.rejected, usage: result.usage };
  }

  // RPC: последние пары для показа, от старых к новым (FR-22, FR-57). Только чтение.
  // retentionDays — действующий срок хранения из настроек (FR-40, ADR-0006).
  async getHistory({ retentionDays } = MEMORY_POLICY) {
    const state = await this.#load({ retentionDays });
    if (!state) return { status: 'not_found' };
    return { status: 'ok', ...this.#tables.history(MEMORY_POLICY.historyMaxPairs) };
  }

  // RPC: New chat (FR-23). В очереди, чтобы не воскресить разговор записью идущего сообщения.
  remove({ retentionDays } = MEMORY_POLICY) {
    return this.#serialize(async () => {
      if (!(await this.#load({ retentionDays }))) return { status: 'not_found' };
      await this.#erase('conversation.deleted');
      return { status: 'ok' };
    });
  }

  // Будильник ставится на срок хранения после последнего сообщения (NFR-04, FM-009).
  async alarm() {
    await this.#erase('conversation.expired');
  }
}
