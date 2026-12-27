// Журнал фонового сжатия памяти (FR-135).

import { logEvent } from '../../../../../platform/logger.js';

// Итог сжатия в журнале: только числа (FR-135).
export function logCompression(result, { memoryStep, windowTokens: tokens, ...fields }) {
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
