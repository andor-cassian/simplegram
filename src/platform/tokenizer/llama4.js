// Токенизатор Llama 4 Scout (ADR-0007): таблица словаря подключена модулем Data (ArrayBuffer,
// правило в wrangler.toml) и открывается один раз на изолят, при первом обращении.

import table from './vendor/llama4/tokenizer-table.bin';
import { createBpeTokenizer } from './bpe-tokenizer.js';

let tokenizer = null;

// onLoad(loadMs) вызывается только при первом открытии таблицы — для события tokenizer.loaded (FR-52).
// Ошибку открытия получает вызывающий и переходит на оценку (FR-53).
export function getLlama4Tokenizer({ onLoad } = {}) {
  if (tokenizer) return tokenizer;
  const started = performance.now();
  tokenizer = createBpeTokenizer(table);
  onLoad?.(performance.now() - started);
  return tokenizer;
}
