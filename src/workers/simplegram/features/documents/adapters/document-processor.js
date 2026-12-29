// Durable Object «Обработка документа»: один объект на версию документа (FR-245, ADR-0019). Работает по
// будильнику порциями: у каждой порции свой запас процессорного времени, вкладку можно закрыть.
// Сам хранит только задание; документ и его состояние — в D1.

import { DurableObject } from 'cloudflare:workers';
import { logEvent } from '../../../../../platform/logger.js';
import { openTokenizer } from '../../../../../platform/tokenizer/open-tokenizer.js';
import { processStep } from '../application/process-document.js';
import { billedTokens } from '../domain/billed-tokens.js';
import { FAILURE, STATUS, isFinalFailure, retryDelayMs } from '../domain/document-rules.js';
import { createDocumentsStore } from './documents-store.js';
import { recordEmbedding } from './embedding-log.js';
import { embedTexts } from './embedding-model.js';
import { createVectorIndex } from './vector-index.js';

const STORAGE_RETRY_MS = 60_000;

export const processorStub = (namespace, documentId) =>
  namespace.get(namespace.idFromName(documentId));

export class DocumentProcessor extends DurableObject {
  // RPC: начать или продолжить. sub — кто загрузил: на него в Statistics записывается расход.
  async start({ documentId, sub, delayMs = 0 }) {
    await this.ctx.storage.put('job', { documentId, sub, failures: 0 });
    await this.ctx.storage.setAlarm(Date.now() + delayMs);
  }

  #ports({ documentId, sub }) {
    return {
      store: createDocumentsStore(this.env.DOCUMENTS),
      vectors: createVectorIndex(this.env.DOCUMENT_VECTORS),
      tokenizer: openTokenizer({ documentId }),
      now: () => Date.now(),
      embed: async (chunks) => {
        const startedAt = Date.now();
        const result = await embedTexts(
          this.env.AI,
          chunks.map(({ text }) => text),
        );
        await recordEmbedding(this.env.STATISTICS, {
          documentId,
          sub,
          texts: chunks.length,
          tokens: billedTokens(chunks.map((chunk) => chunk.tokens)),
          startedAt,
          result,
        });
        return result;
      },
    };
  }

  async #finish(job) {
    await this.ctx.storage.deleteAll();
    logEvent('info', 'document.finished', { documentId: job.documentId });
  }

  // Прежняя версия уже заменена, остались её векторы. Поиск берёт только чанки из D1, поэтому сбой
  // здесь не портит ответы: удаление повторяется, а документ готов.
  async #removeOldVectors(job) {
    await createVectorIndex(this.env.DOCUMENT_VECTORS).remove(job.oldVectorIds);
    await this.#finish(job);
  }

  async #next(job) {
    if (job.oldVectorIds) return this.#removeOldVectors(job);
    const { status, oldVectorIds } = await processStep(job.documentId, this.#ports(job));
    if (status === 'more') {
      await this.ctx.storage.put('job', { ...job, failures: 0 });
      return this.ctx.storage.setAlarm(Date.now());
    }
    if (status === 'gone' || oldVectorIds.length === 0) return this.#finish(job);
    await this.ctx.storage.put('job', { ...job, failures: 0, oldVectorIds });
    return this.ctx.storage.setAlarm(Date.now());
  }

  async #retryLater(job, error) {
    const reason = error?.reason ?? FAILURE.storage;
    const failures = job.failures + 1;
    logEvent('error', 'document.step_failed', {
      documentId: job.documentId,
      reason,
      failures,
      errorName: error?.name,
      errorMessage: error?.message,
    });
    const isFinal = !job.oldVectorIds && isFinalFailure(reason, failures);
    if (isFinal) {
      const store = createDocumentsStore(this.env.DOCUMENTS);
      await store.setStatus(job.documentId, STATUS.failed, reason);
      return this.ctx.storage.deleteAll();
    }
    await this.ctx.storage.put('job', { ...job, failures });
    const delay = job.oldVectorIds ? STORAGE_RETRY_MS : retryDelayMs(failures);
    return this.ctx.storage.setAlarm(Date.now() + delay);
  }

  async alarm() {
    const job = await this.ctx.storage.get('job');
    if (!job) return;
    try {
      await this.#next(job);
    } catch (error) {
      try {
        await this.#retryLater(job, error);
      } catch (storageError) {
        // База не приняла и состояние Failed: без повтора документ навсегда остался бы Processing.
        logEvent('error', 'document.state_failed', {
          documentId: job.documentId,
          errorName: storageError?.name,
        });
        await this.ctx.storage.setAlarm(Date.now() + STORAGE_RETRY_MS);
      }
    }
  }
}
