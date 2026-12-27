// Итог фонового сжатия и состояние разговора (ADR-0013). Без хранилища.

import { MEMORY_STEP } from './conversation-context.js';

// Номер самой старой пары окна: окно — последние пары протокола.
export const firstSequence = ({ meta, window }) => meta.nextSequence - window.length;

// Состояние после сжатия: отметка снята; при успехе — новая сводка и окно без свёрнутых пар.
// first — номер первой пары окна, прочитанного до вызова модели.
export function compressedState(current, result, first) {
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
export const withoutStep = (result) => ({
  ...result,
  step: MEMORY_STEP.reply,
  memoryTrigger: undefined,
});
