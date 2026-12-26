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
// ADR-0013: память сжимается в фоне. После ответа, которому нужно сжатие, объект ставит будильник на
// сейчас, и alarm() вызывает сводку. Тот же будильник удаляет разговор по сроку хранения.
//
// Модель ответа записывается в разговор при первом сообщении и не меняется (FR-147, ADR-0015).
//
// Модель для ответа и фактов объект не вызывает сам: функцию «спросить модель» передаёт воркер
// по RPC вместе с сообщением (ADR-0005, п. 7). У будильника запроса нет, поэтому для сжатия —
// env.AI объекта. Политику памяти и промпты воркер тоже передаёт с сообщением —
// это действующие настройки из админки (ADR-0006); без них — значения по умолчанию.
// Окно и сводка хранятся вместе с числом токенов, посчитанным один раз (FR-46, ADR-0007).
// По RPC теряются классы ошибок, поэтому методы возвращают результат данными:
// { status: 'ok' | 'not_found' | 'invalid' | 'model_unavailable' | 'bad_output', … }.

import { DurableObject } from 'cloudflare:workers';
import compactPrompt from '../../../../../prompts/web-chat/all-models/compact.md';
import extractPrompt from '../../../../../prompts/web-chat/all-models/extract-facts.md';
import summarizePrompt from '../../../../../prompts/web-chat/all-models/summarize.md';
import { logEvent } from '../../../../../platform/logger.js';
import { openTokenizer } from '../../../../../platform/tokenizer/open-tokenizer.js';
import { compressMemory } from '../application/compress-memory.js';
import { extractFacts } from '../application/extract-facts.js';
import { ModelBadOutputError, ModelUnavailableError } from '../application/model-errors.js';
import { replyInConversation } from '../application/reply-in-conversation.js';
import { readChatSettings } from '../../settings/adapters/settings-store.js';
import { MEMORY_STEP, windowTokens } from '../domain/conversation-context.js';
import { MEMORY_POLICY, retentionMs } from '../domain/memory-policy.js';
import { matchExpression } from '../domain/memory-recall.js';
import { InvalidMessageTextError } from '../domain/message-text.js';
import { ConversationTables } from './conversation-tables.js';
import { withModelCallLog } from './model-call-log.js';
import { MODEL_CONFIG } from './model-config.js';
import { modelOfConversation, withReplyModel } from './models/all-models/conversation-model.js';
import { DEFAULT_MODEL } from './models/all-models/model-list.js';
import { SEARCH_TOOL_NAME, toolPromptsOf } from './tool-prompts.js';
import { createWorkersAiModel } from './workers-ai-model.js';

const PROMPTS = Object.freeze({
  system: DEFAULT_MODEL.systemPrompt,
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

// Итог сжатия в журнале: только числа (FR-135).
function logCompression(result, { memoryStep, windowTokens: tokens, ...fields }) {
  if (result.status === 'ok') {
    logEvent('info', 'memory.compressed', {
      ...fields,
      memoryStep,
      pairs: result.folded,
      summaryTokens: result.summaryTokens,
      windowTokens: tokens,
    });
  } else if (result.status === 'failed') {
    logEvent('warn', 'memory.compress_failed', { ...fields, memoryStep, reason: result.reason });
  }
}

// Номер самой старой пары окна: окно — последние пары протокола.
const firstSequence = ({ meta, window }) => meta.nextSequence - window.length;

// Состояние после сжатия: отметка снята; при успехе — новая сводка и окно без свёрнутых пар.
// first — номер первой пары окна, прочитанного до вызова модели.
function compressedState(current, result, first) {
  const meta = {
    ...current.meta,
    compression: { ...current.meta.compression, pending: false },
  };
  if (result.status !== 'ok') return { meta, window: current.window };
  const { summary, summaryTokens } = result;
  const folded = Math.max(0, first + result.folded - firstSequence(current));
  return { meta: { ...meta, summary, summaryTokens }, window: current.window.slice(folded) };
}

// Сжатие закончилось, пока модель отвечала: шаг выбран по прежнему окну, второе сжатие сразу после
// первого не нужно. Новое окно оценит следующее сообщение (FR-130).
const withoutStep = (result) => ({ ...result, step: MEMORY_STEP.reply, memoryTrigger: undefined });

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
  // Идёт сжатие: второе одновременно не запускается (FR-130).
  #compressing = false;
  // Сколько сжатий записано этим экземпляром: сообщение видит, что окно изменилось, пока модель отвечала.
  #compressions = 0;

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

  // Состояние с новой парой. Если за время ответа записалось сжатие, пара добавляется к новому окну,
  // а не к прочитанному до вызова модели (FR-130, FM-083).
  #merged(state, result, compressionsBefore) {
    const current = this.#tables.current();
    if (!current || this.#compressions === compressionsBefore) {
      const { summary, summaryTokens, window } = result;
      // Отметка — текущая: неудачное сжатие могло снять её, пока модель отвечала.
      const { compression } = (current ?? state)?.meta ?? {};
      return { meta: { ...state?.meta, summary, summaryTokens, compression }, window };
    }
    return { meta: current.meta, window: [...current.window, result.window.at(-1)] };
  }

  // Пара, окно, сводка и метаданные записываются одной транзакцией (FR-60, FM-008), вместе с
  // отметкой о нужном сжатии. Возвращает номер пары — по ней потом извлекаются факты (FR-96).
  async #save({ meta, window }, { step }, { idempotencyKey, model, policy, requestId }) {
    const now = Date.now();
    const sequence = meta.nextSequence ?? 0;
    const { text, reply, tokens } = window.at(-1);
    const createdAt = new Date(now).toISOString();
    const needed = step !== MEMORY_STEP.reply && !this.#compressing;
    // Новая пара остаётся в окне: сворачиваются только пары до неё.
    const compression = needed
      ? { pending: true, step, beforeSequence: sequence, requestId }
      : meta.compression;
    this.#tables.saveMessage({
      meta: {
        ...meta,
        model: model.id,
        lastMessageAt: now,
        nextSequence: sequence + 1,
        compression,
      },
      window,
      pair: { seq: sequence, text, reply, tokens, key: idempotencyKey, createdAt },
    });
    const compressNow = compression?.pending && !this.#compressing;
    await this.ctx.storage.setAlarm(compressNow ? now : now + retentionMs(policy));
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

  async #answer(state, message, askModel) {
    const { text, model, policy, prompts, requestId } = message;
    const tokenizer = openTokenizer({ requestId });
    // summaryTokens нет у разговоров до этапа 5 — тогда сводка досчитывается (FR-47).
    const conversation = {
      summary: state?.meta.summary ?? '',
      summaryTokens: state?.meta.summaryTokens,
      window: state?.window ?? [],
      hasOlderPairs: Boolean(state) && firstSequence(state) > 0,
      facts: this.#tables.activeFacts(),
    };
    const compressionsBefore = this.#compressions;
    const replied = await replyInConversation(conversation, text, {
      askModel: (request) => askModel({ ...request, model: model.id }),
      tokenizer,
      prompts,
      policy,
      attempts: MODEL_CONFIG.attempts,
      searchHistory: this.#searchFor(state),
      ...toolPromptsOf(model),
    });
    const result = this.#compressions === compressionsBefore ? replied : withoutStep(replied);
    logToolCalls(result.toolCalls, requestId);
    const next = this.#merged(state, result, compressionsBefore);
    const sequence = await this.#save(next, result, message);
    return {
      status: 'ok',
      reply: result.reply,
      sequence,
      memoryStep: result.step,
      memoryTrigger: result.memoryTrigger,
      trimmedPairs: result.trimmedPairs,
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
    const prepared = withReplyModel(state, message);
    const model = prepared.model.id;
    const replayed = this.#replayed(state, message.idempotencyKey);
    if (replayed) return { ...replayed, model };
    try {
      return { ...(await this.#answer(state, prepared, askModel)), model };
    } catch (error) {
      return { ...failureFrom(error), model };
    }
  }

  // RPC: сообщение в разговор. isNew — разговор только что создан воркером (FR-16);
  // для неизвестного разговора без isNew ничего не создаётся (TM-011, TM-012).
  // message: { text, idempotencyKey, isNew, policy?, prompts?, replyModels?, requestId? }.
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
    const { model } = modelOfConversation(state);
    return {
      status: 'ok',
      model: model.id,
      ...this.#tables.history(MEMORY_POLICY.historyMaxPairs),
    };
  }

  // RPC: New chat (FR-23). В очереди, чтобы не воскресить разговор записью идущего сообщения.
  remove({ retentionDays } = MEMORY_POLICY) {
    return this.#serialize(async () => {
      if (!(await this.#load({ retentionDays }))) return { status: 'not_found' };
      await this.#erase('conversation.deleted');
      return { status: 'ok' };
    });
  }

  // Один вызов сводки по отметке в метаданных. Итог применяется к состоянию на момент записи:
  // из окна уходят только свёрнутые пары, новые остаются (FR-130). Сбой — только в журнал (FR-128).
  async #compress(state, { policy, prompts, modelConfig }) {
    const { step, beforeSequence, requestId } = state.meta.compression;
    const first = firstSequence(state);
    const startedAt = Date.now();
    const result = await compressMemory(
      {
        step,
        summary: state.meta.summary,
        pairs: state.window.slice(0, Math.max(0, beforeSequence - first)),
        facts: this.#tables.activeFacts(),
      },
      {
        askModel: withModelCallLog(createWorkersAiModel(this.env.AI, modelConfig), requestId),
        attempts: MODEL_CONFIG.attempts,
        policy,
        prompts,
        tokenizer: openTokenizer({ requestId }),
      },
      // Исключение из alarm() платформа повторила бы до 6 раз, каждый раз с вызовом модели
      // (ADR-0013, п. 5).
    ).catch((error) => ({ status: 'failed', reason: error?.name ?? 'error' }));
    const current = this.#tables.current();
    // Разговор удалён во время сжатия: итог отбрасывается (FR-131).
    if (!current) return;
    const { meta, window } = compressedState(current, result, first);
    this.#tables.saveState({ meta, window });
    if (result.status === 'ok') this.#compressions += 1;
    logCompression(result, {
      requestId,
      memoryStep: step,
      windowTokens: windowTokens(window),
      durationMs: Date.now() - startedAt,
    });
  }

  // Будильник один на две задачи (ADR-0013, п. 2): сжатие по отметке и срок хранения (NFR-04, FM-009).
  // Срок ставится до вызова модели, чтобы сбой сжатия не оставил разговор без будильника (FM-084).
  async alarm() {
    const compression = this.#tables.current()?.meta.compression;
    if (!compression) {
      await this.#erase('conversation.expired');
      return;
    }
    const { chat } = await readChatSettings(this.env, compression.requestId);
    // Платформа может повторить будильник после сбоя: живой разговор он не удаляет, истёкший
    // удаляет #load.
    const state = await this.#load(chat.policy, compression.requestId);
    if (!state) return;
    await this.ctx.storage.setAlarm(state.meta.lastMessageAt + retentionMs(chat.policy));
    if (!state.meta.compression?.pending || this.#compressing) return;
    this.#compressing = true;
    try {
      await this.#compress(state, chat);
    } finally {
      this.#compressing = false;
    }
  }
}
