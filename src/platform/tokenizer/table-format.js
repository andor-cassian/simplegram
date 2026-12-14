// Формат двоичной таблицы словаря токенизатора (ADR-0007, FM-024). Общий для скрипта сборки
// scripts/build-tokenizer-table.js и токенизатора в воркере, чтобы хеш и раскладка не разошлись.
//
// Раскладка, все числа — uint32 little-endian:
//   заголовок: FORMAT_VERSION, число ячеек (степень двойки), длина байтов токенов, число токенов
//   ячейки: по два числа — (длина << 24) | смещение в байтах токенов, ранг; пустая ячейка — EMPTY
//   байты токенов подряд
// Открытая адресация с линейным пробированием; ячеек больше чем вдвое против токенов.

export const FORMAT_VERSION = 1;
export const HEADER_WORDS = 4;
export const EMPTY = 0xffffffff;
export const MAX_TOKEN_BYTES = 0xff;
export const MAX_BLOB_BYTES = 0xffffff;

// FNV-1a по байтам bytes[start, end).
export function hashBytes(bytes, start, end) {
  let hash = 2166136261;
  for (let index = start; index < end; index += 1) {
    hash = Math.imul(hash ^ bytes[index], 16777619);
  }
  return hash >>> 0;
}
