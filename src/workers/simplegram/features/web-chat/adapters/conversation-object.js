// Durable Object «Разговор»: один объект на разговор, хранилище SQLite (ADR-0005, FR-06).
// Хранит сводку, окно и историю для показа; выстраивает сообщения разговора в очередь;
// удаляет разговор через срок хранения из настроек после последнего сообщения.
//
// Модель объект не вызывает сам: функцию «спросить модель» передаёт воркер по RPC вместе
// с сообщением (ADR-0005, п. 7). Политику памяти и промпты воркер тоже передаёт с сообщением —
// это действующие настройки из админки (ADR-0006); без них — значения по умолчанию.
// Окно и сводка хранятся вместе с числом токенов, посчитанным один раз (FR-46, ADR-0007).
// По RPC теряются классы ошибок, поэтому методы возвращают результат данными:
// { status: 'ok' | 'not_found' | 'invalid' | 'model_unavailable' | 'bad_output', … }.

import { DurableObject } from 'cloudflare:workers';
import compactPrompt from '../../../../../prompts/web-chat/compact.md';
import summarizePrompt from '../../../../../prompts/web-chat/summarize.md';
import systemPrompt from '../../../../../prompts/web-chat/system.md';
import { logEvent } from '../../../../../platform/logger.js';
import { openTokenizer } from '../../../../../platform/tokenizer/open-tokenizer.js';
import { ModelBadOutputError, ModelUnavailableError } from '../application/model-errors.js';
import { replyInConversation } from '../application/reply-in-conversation.js';
import { windowTokens } from '../domain/conversation-context.js';
import { MEMORY_POLICY, retentionMs } from '../domain/memory-policy.js';
import { InvalidMessageTextError } from '../domain/message-text.js';
import { MODEL_CONFIG } from './model-config.js';

const PROMPTS = Object.freeze({
  system: systemPrompt,
  summarize: summarizePrompt,
  compact: compactPrompt,
});

// Ключи хранилища. Каждая пара истории — отдельный ключ: так разговор не упирается в предел
// размера одного значения, а старые пары удаляются по одной (NFR-12).
const META_KEY = 'meta';
const WINDOW_KEY = 'window';
const PAIR_PREFIX = 'pair:';
const pairKey = (sequence) => `${PAIR_PREFIX}${String(sequence).padStart(12, '0')}`;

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

  // Запросы, меняющие разговор, выполняются строго по одному, включая вызовы модели
  // (FR-25, TM-013): иначе во время ожидания модели второй запрос прочитал бы старое окно.
  #serialize(task) {
    const run = this.#queue.then(task, task);
    this.#queue = run.catch(() => {});
    return run;
  }

  // Метаданные разговора или null. Истёкший разговор удаляется на месте, даже если
  // будильник не сработал (FM-009): просроченные данные не показываются и не используются.
  async #loadMeta(policy) {
    const meta = await this.ctx.storage.get(META_KEY);
    if (!meta) return null;
    if (Date.now() - meta.lastMessageAt < retentionMs(policy)) return meta;
    await this.#erase('conversation.expired');
    return null;
  }

  async #erase(event) {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    logEvent('info', event);
  }

  async #findReplyByKey(idempotencyKey) {
    const pairs = await this.ctx.storage.list({ prefix: PAIR_PREFIX });
    return [...pairs.values()].find(({ key }) => key === idempotencyKey)?.reply ?? null;
  }

  // Пара, окно, сводка и метаданные записываются одной транзакцией (FM-008).
  async #save(meta, result, idempotencyKey, policy) {
    const now = Date.now();
    const sequence = meta?.nextSequence ?? 0;
    let firstSequence = meta?.firstSequence ?? 0;
    const evicted = [];
    while (sequence + 1 - firstSequence > policy.historyMaxPairs) {
      evicted.push(pairKey(firstSequence));
      firstSequence += 1;
    }
    const { text, reply } = result.window.at(-1);
    await this.ctx.storage.transaction(async (txn) => {
      await txn.put({
        [META_KEY]: {
          lastMessageAt: now,
          summary: result.summary,
          summaryTokens: result.summaryTokens,
          nextSequence: sequence + 1,
          firstSequence,
        },
        [WINDOW_KEY]: result.window,
        [pairKey(sequence)]: { text, reply, key: idempotencyKey ?? null },
      });
      if (evicted.length > 0) await txn.delete(evicted);
    });
    await this.ctx.storage.setAlarm(now + retentionMs(policy));
  }

  // Повтор с тем же Idempotency-Key возвращает сохранённый ответ без вызова модели (CON-07, FM-012).
  async #replayed(meta, idempotencyKey) {
    if (!meta || !idempotencyKey) return null;
    const savedReply = await this.#findReplyByKey(idempotencyKey);
    return savedReply ? { status: 'ok', reply: savedReply, replayed: true } : null;
  }

  async #answer(meta, { text, idempotencyKey, policy, prompts, requestId }, askModel) {
    const window = meta ? ((await this.ctx.storage.get(WINDOW_KEY)) ?? []) : [];
    const tokenizer = openTokenizer({ requestId });
    // summaryTokens нет у разговоров до этапа 5 — тогда сводка досчитывается (FR-47).
    const conversation = {
      summary: meta?.summary ?? '',
      summaryTokens: meta?.summaryTokens,
      window,
    };
    const result = await replyInConversation(conversation, text, {
      askModel,
      tokenizer,
      prompts,
      policy,
      attempts: MODEL_CONFIG.attempts,
    });
    await this.#save(meta, result, idempotencyKey, policy);
    return {
      status: 'ok',
      reply: result.reply,
      memoryStep: result.step,
      attempts: result.attempts,
      usage: result.usage,
      textLength: result.textLength,
      promptTokens: result.promptTokens,
      windowSize: result.window.length,
      // В запасном режиме числа токенов не сохраняются (AUD-2026-004).
      windowTokens: tokenizer.exact ? windowTokens(result.window) : undefined,
      summaryTokens: result.summaryTokens,
      tokenizeMs: tokenizer.elapsedMs(),
      tokenizerExact: tokenizer.exact,
    };
  }

  async #reply(message, askModel) {
    const meta = await this.#loadMeta(message.policy);
    if (!meta && !message.isNew) return { status: 'not_found' };
    const replayed = await this.#replayed(meta, message.idempotencyKey);
    if (replayed) return replayed;
    try {
      return await this.#answer(meta, message, askModel);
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

  // RPC: история для показа, от старых пар к новым (FR-22, NFR-12). Только чтение.
  // retentionDays — действующий срок хранения из настроек (FR-40, ADR-0006).
  async getHistory({ retentionDays } = MEMORY_POLICY) {
    const meta = await this.#loadMeta({ retentionDays });
    if (!meta) return { status: 'not_found' };
    const pairs = await this.ctx.storage.list({ prefix: PAIR_PREFIX });
    return {
      status: 'ok',
      messages: [...pairs.values()].map(({ text, reply }) => ({ text, reply })),
      truncated: meta.firstSequence > 0,
    };
  }

  // RPC: New chat (FR-23). В очереди, чтобы не воскресить разговор записью идущего сообщения.
  remove({ retentionDays } = MEMORY_POLICY) {
    return this.#serialize(async () => {
      if (!(await this.#loadMeta({ retentionDays }))) return { status: 'not_found' };
      await this.#erase('conversation.deleted');
      return { status: 'ok' };
    });
  }

  // Будильник ставится на 7 дней после последнего сообщения (NFR-04, FM-009).
  async alarm() {
    await this.#erase('conversation.expired');
  }
}
