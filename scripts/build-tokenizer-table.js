#!/usr/bin/env node
// Строит двоичную таблицу словаря токенизатора Llama 4 из tokenizer.model (ADR-0007, FM-024).
// Таблицу воркер открывает без разбора словаря при старте; формат — src/platform/tokenizer/table-format.js.
//   src/platform/tokenizer/vendor/llama4/tokenizer.model → src/platform/tokenizer/vendor/llama4/tokenizer-table.bin
//
// Запуск:
//   node scripts/build-tokenizer-table.js          перестроить таблицу
//   node scripts/build-tokenizer-table.js --check  проверить SHA-256 словаря и что таблица совпадает с ним, для CI

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  FORMAT_VERSION,
  HEADER_WORDS,
  EMPTY,
  MAX_TOKEN_BYTES,
  MAX_BLOB_BYTES,
  hashBytes,
} from '../src/platform/tokenizer/table-format.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = join(ROOT, 'src/platform/tokenizer/vendor/llama4');
const MODEL = join(VENDOR, 'tokenizer.model');
const TABLE = join(VENDOR, 'tokenizer-table.bin');

// Официальный файл meta-llama/llama-models, models/llama4/tokenizer.model (TM-025).
const MODEL_SHA256 = 'd0bdbaf59b0762c8c807617e2d8ea51420eb1b1de266df2495be755c8e0ed6ed';
const TOKEN_COUNT = 200_000;
const SLOTS = 1 << 19;

// Строки словаря: «base64 ранг». Ранги — ровно 0…TOKEN_COUNT − 1, каждый один раз.
function parseModel(text) {
  const entries = [];
  const seen = new Set();
  for (const line of text.split('\n')) {
    if (line === '') continue;
    const [base64, rankText] = line.split(' ');
    const bytes = Buffer.from(base64, 'base64');
    const rank = Number(rankText);
    if (!Number.isInteger(rank) || rank < 0 || rank >= TOKEN_COUNT || seen.has(rank)) {
      throw new Error(`Неверный ранг в словаре: ${line}`);
    }
    if (bytes.length === 0 || bytes.length > MAX_TOKEN_BYTES) {
      throw new Error(`Токен ранга ${rank} длиной ${bytes.length} байт не помещается в таблицу`);
    }
    seen.add(rank);
    entries.push({ bytes, rank });
  }
  if (entries.length !== TOKEN_COUNT) {
    throw new Error(`В словаре ${entries.length} токенов, ожидалось ${TOKEN_COUNT}`);
  }
  return entries;
}

function buildTable(entries) {
  const blob = Buffer.concat(entries.map(({ bytes }) => bytes));
  if (blob.length > MAX_BLOB_BYTES)
    throw new Error('Байты токенов не помещаются в 24-битное смещение');
  const slots = new Uint32Array(SLOTS * 2).fill(EMPTY);
  let offset = 0;
  for (const { bytes, rank } of entries) {
    let slot = hashBytes(bytes, 0, bytes.length) & (SLOTS - 1);
    while (slots[slot * 2] !== EMPTY) slot = (slot + 1) & (SLOTS - 1);
    slots[slot * 2] = ((bytes.length << 24) | offset) >>> 0;
    slots[slot * 2 + 1] = rank;
    offset += bytes.length;
  }
  const header = new Uint32Array([FORMAT_VERSION, SLOTS, blob.length, entries.length]);
  if (header.length !== HEADER_WORDS) throw new Error('Заголовок таблицы не совпадает с форматом');
  return Buffer.concat([Buffer.from(header.buffer), Buffer.from(slots.buffer), blob]);
}

function readTable() {
  try {
    return readFileSync(TABLE);
  } catch {
    return null;
  }
}

try {
  const isCheck = process.argv.includes('--check');
  const model = readFileSync(MODEL);
  const sha256 = createHash('sha256').update(model).digest('hex');
  if (sha256 !== MODEL_SHA256) {
    throw new Error(
      `SHA-256 словаря ${sha256} не совпадает с официальным ${MODEL_SHA256} (TM-025)`,
    );
  }
  const table = buildTable(parseModel(model.toString('utf8')));
  const current = readTable();
  if (current !== null && current.equals(table)) {
    console.log('Таблица токенизатора совпадает со словарём.');
  } else if (isCheck) {
    console.error('Таблица токенизатора устарела, запустите node scripts/build-tokenizer-table.js');
    process.exit(1);
  } else {
    writeFileSync(TABLE, table);
    console.log(`Обновлено: ${TABLE} (${table.length} байт)`);
  }
} catch (error) {
  console.error(error.message);
  process.exit(1);
}
