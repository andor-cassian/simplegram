// Токенизатор BPE формата tiktoken по двоичной таблице словаря (ADR-0007). Чистый модуль без
// ввода-вывода: таблица передаётся параметром. Только считает токены и режет текст по границе
// токена — идентификаторы токенов не нужны.
//
// Защита от дорогих текстов (TM-024): слияния идут через очередь с приоритетом по рангу, а не
// перебором всех пар на каждом шаге; кусок длиннее CHUNK_BYTES считается частями.

import { FORMAT_VERSION, HEADER_WORDS, EMPTY, hashBytes } from './table-format.js';

const CHUNK_BYTES = 400;

// Разбиение текста на куски — O200K_PATTERN из meta-llama/llama-models (models/llama4/tokenizer.py).
// Группа «(?i:'s|…)» из Python развёрнута в классы символов: в JS нет локального флага i.
const CONTRACTION = "(?:'[sS]|'[tT]|'[rR][eE]|'[vV][eE]|'[mM]|'[lL][lL]|'[dD])";
const PATTERN = new RegExp(
  [
    `[^\\r\\n\\p{L}\\p{N}]?[\\p{Lu}\\p{Lt}\\p{Lm}\\p{Lo}\\p{M}]*[\\p{Ll}\\p{Lm}\\p{Lo}\\p{M}]+${CONTRACTION}?`,
    `[^\\r\\n\\p{L}\\p{N}]?[\\p{Lu}\\p{Lt}\\p{Lm}\\p{Lo}\\p{M}]+[\\p{Ll}\\p{Lm}\\p{Lo}\\p{M}]*${CONTRACTION}?`,
    '\\p{N}{1,3}',
    ' ?[^\\s\\p{L}\\p{N}]+[\\r\\n/]*',
    '\\s*[\\r\\n]+',
    '\\s+(?!\\S)',
    '\\s+',
  ].join('|'),
  'gu',
);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

// Открывает таблицу: проверяет заголовок и возвращает поиск ранга последовательности байтов.
function openTable(buffer) {
  if (!(buffer instanceof ArrayBuffer) || buffer.byteLength < HEADER_WORDS * 4) {
    throw new Error('Tokenizer table is missing or too short');
  }
  const [version, slots, blobLength] = new Uint32Array(buffer, 0, HEADER_WORDS);
  const slotsBytes = slots * 8;
  if (
    version !== FORMAT_VERSION ||
    (slots & (slots - 1)) !== 0 ||
    buffer.byteLength !== HEADER_WORDS * 4 + slotsBytes + blobLength
  ) {
    throw new Error('Tokenizer table has an unexpected format');
  }
  const table = new Uint32Array(buffer, HEADER_WORDS * 4, slots * 2);
  const blob = new Uint8Array(buffer, HEADER_WORDS * 4 + slotsBytes, blobLength);
  const mask = slots - 1;

  // Совпадает ли токен по смещению offset в байтах словаря с bytes[start, end).
  const sameBytes = (offset, bytes, start, end) => {
    for (let index = start; index < end; index += 1) {
      if (blob[offset + index - start] !== bytes[index]) return false;
    }
    return true;
  };

  return function rankOf(bytes, start, end) {
    let slot = hashBytes(bytes, start, end) & mask;
    for (;;) {
      const packed = table[slot * 2];
      if (packed === EMPTY) return -1;
      if (packed >>> 24 === end - start && sameBytes(packed & 0xffffff, bytes, start, end)) {
        return table[slot * 2 + 1];
      }
      slot = (slot + 1) & mask;
    }
  };
}

// Позиция пары внутри куска занимает младшие биты ключа очереди: кусок не длиннее CHUNK_BYTES.
const POSITION_BITS = 9;
if (CHUNK_BYTES > 1 << POSITION_BITS) throw new Error('CHUNK_BYTES does not fit the queue key');

// Минимальная куча пар на типизированных массивах, без выделения памяти на каждую запись.
// Ключ — ранг · 512 + позиция: при равном ранге раньше левая пара, как в tiktoken.
function createHeap(capacity) {
  const keys = new Int32Array(capacity);
  const versions = new Int32Array(capacity);
  let size = 0;
  const swap = (a, b) => {
    [keys[a], keys[b]] = [keys[b], keys[a]];
    [versions[a], versions[b]] = [versions[b], versions[a]];
  };
  return {
    get size() {
      return size;
    },
    push(rank, position, version) {
      let child = size;
      keys[child] = (rank << POSITION_BITS) | position;
      versions[child] = version;
      size += 1;
      while (child > 0) {
        const parent = (child - 1) >> 1;
        if (keys[parent] <= keys[child]) break;
        swap(child, parent);
        child = parent;
      }
    },
    // Снимает верх кучи; позиция и версия записи — в popped.
    pop(popped) {
      popped.position = keys[0] & ((1 << POSITION_BITS) - 1);
      popped.version = versions[0];
      size -= 1;
      keys[0] = keys[size];
      versions[0] = versions[size];
      let parent = 0;
      for (;;) {
        const left = parent * 2 + 1;
        let smallest = parent;
        if (left < size && keys[left] < keys[smallest]) smallest = left;
        if (left + 1 < size && keys[left + 1] < keys[smallest]) smallest = left + 1;
        if (smallest === parent) break;
        swap(smallest, parent);
        parent = smallest;
      }
    },
  };
}

// Части куска bytes[0, length) — связный список; изначально каждая часть — один байт.
function createParts(bytes, rankOf) {
  const length = bytes.length;
  const next = Int32Array.from({ length }, (_, index) => (index + 1 < length ? index + 1 : -1));
  const prev = Int32Array.from({ length }, (_, index) => index - 1);
  const version = new Int32Array(length);
  const alive = new Uint8Array(length).fill(1);
  const pairRank = (index) => {
    const right = next[index];
    if (right === -1) return -1;
    return rankOf(bytes, index, next[right] === -1 ? length : next[right]);
  };
  // Склеивает часть index со следующей.
  const merge = (index) => {
    const right = next[index];
    alive[right] = 0;
    next[index] = next[right];
    if (next[right] !== -1) prev[next[right]] = index;
  };
  const starts = () => {
    const result = [];
    for (let index = 0; index !== -1; index = next[index]) result.push(index);
    return result;
  };
  return { next, prev, version, alive, pairRank, merge, starts };
}

// BPE одного куска: возвращает начала токенов по возрастанию. Пары лежат в очереди по рангу;
// версия части растёт при каждом изменении её пары, и устаревшие записи пропускаются.
function mergeParts(bytes, rankOf) {
  if (bytes.length <= 1 || rankOf(bytes, 0, bytes.length) >= 0) return [0];
  const parts = createParts(bytes, rankOf);
  // Каждое слияние добавляет не больше двух записей к исходным length − 1.
  const queue = createHeap(bytes.length * 3);
  const enqueue = (index) => {
    const rank = parts.pairRank(index);
    if (rank >= 0) queue.push(rank, index, parts.version[index]);
  };
  const popped = { position: 0, version: 0 };

  for (let index = 0; index < bytes.length - 1; index += 1) enqueue(index);
  while (queue.size > 0) {
    queue.pop(popped);
    const index = popped.position;
    // Запись устарела: часть уже склеена с левой или её пара изменилась после постановки в очередь.
    if (parts.alive[index] !== 1 || parts.version[index] !== popped.version) continue;
    parts.merge(index);
    parts.version[index] += 1;
    enqueue(index);
    const before = parts.prev[index];
    if (before >= 0) {
      parts.version[before] += 1;
      enqueue(before);
    }
  }
  return parts.starts();
}

// Куски текста в байтах UTF-8; длинные куски делятся на части по CHUNK_BYTES.
function* pieces(text) {
  for (const [match] of text.matchAll(PATTERN)) {
    const bytes = encoder.encode(match);
    if (bytes.length <= CHUNK_BYTES) {
      yield bytes;
      continue;
    }
    for (let start = 0; start < bytes.length; start += CHUNK_BYTES) {
      yield bytes.subarray(start, start + CHUNK_BYTES);
    }
  }
}

// Длина начала bytes[0, end) без незаконченного символа UTF-8 в конце (FM-028).
function completeUtf8Length(bytes, end) {
  let lead = end - 1;
  while (lead > 0 && end - lead < 4 && (bytes[lead] & 0xc0) === 0x80) lead -= 1;
  if (lead < 0) return 0;
  const byte = bytes[lead];
  let size = 1;
  if (byte >= 0xf0) size = 4;
  else if (byte >= 0xe0) size = 3;
  else if (byte >= 0xc0) size = 2;
  return lead + size <= end ? end : lead;
}

export function createBpeTokenizer(tableBuffer) {
  const rankOf = openTable(tableBuffer);

  // Число токенов текста. С upTo подсчёт останавливается, как только число превысило upTo, —
  // проверке лимита сообщения не нужно точное число длинного текста (TM-024).
  function count(text, upTo = Infinity) {
    let total = 0;
    for (const bytes of pieces(text)) {
      total += mergeParts(bytes, rankOf).length;
      if (total > upTo) break;
    }
    return total;
  }

  // Начало текста не длиннее maxTokens токенов, обрезанное по границе токена.
  function truncate(text, maxTokens) {
    const kept = [];
    let total = 0;
    let cut = false;
    for (const bytes of pieces(text)) {
      const starts = mergeParts(bytes, rankOf);
      if (total + starts.length <= maxTokens) {
        kept.push(bytes);
        total += starts.length;
        continue;
      }
      const room = maxTokens - total;
      if (room > 0) kept.push(bytes.subarray(0, starts[room]));
      cut = true;
      break;
    }
    if (!cut) return text;
    const joined = new Uint8Array(kept.reduce((sum, bytes) => sum + bytes.length, 0));
    let offset = 0;
    for (const bytes of kept) {
      joined.set(bytes, offset);
      offset += bytes.length;
    }
    let result = decoder.decode(joined.subarray(0, completeUtf8Length(joined, joined.length)));
    // Новое разбиение обрезанного текста может дать токен-другой сверху — укорачиваем по символу.
    while (result.length > 0 && count(result) > maxTokens) {
      result = Array.from(result).slice(0, -1).join('');
    }
    return result;
  }

  return { count, truncate };
}
