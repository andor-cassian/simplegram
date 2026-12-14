import { describe, expect, it } from 'vitest';
import table from './vendor/llama4/tokenizer-table.bin';
import { createBpeTokenizer } from './bpe-tokenizer.js';
import { createEstimateTokenizer, estimateTokens } from './estimate.js';

// Таблица собрана scripts/build-tokenizer-table.js из официального tokenizer.model Meta (SHA-256
// словаря сверяет скрипт в npm run check). Здесь проверяется, что в воркер попадает именно она (TM-025).
const TABLE_SHA256 = '334a0fbab5cc48e01094601bb5f502e02469b0166ddbd6329dc34e5370d7aa74';

// Эталон — js-tiktoken 1.0.21 со словарём Llama 4 и O200K_PATTERN (сверка 2026-12-14, ADR-0007).
const REFERENCE = [
  [
    'English',
    'Hello! My name is Alexander and I live in Berlin. Could you explain how sliding windows work?',
    20,
  ],
  [
    'Russian',
    'Привет! Меня зовут Александр, я живу в Берлине. Объясни, как работает скользящее окно.',
    26,
  ],
  ['code', 'function f(x) { return x.map((y) => y * 2).filter(Boolean); } // TODO: fix\n', 26],
  ['contractions', "I'm sure it's fine, we've done it, they'll see, you'd know. DON'T SHOUT", 19],
  ['numbers', '1234567 3.14159 2026-12-14', 15],
  ['one emoji', '😀', 2],
  ['600 emoji', '😀'.repeat(600), 1200],
  ['CJK', '中文测试，你好世界。', 6],
  ['whitespace', 'a   b\n\n\n  c \t d   ', 9],
  ['empty', '', 0],
  ['2000 letters', 'a'.repeat(2000), 125],
];

const tokenizer = createBpeTokenizer(table);

const sha256 = async (buffer) =>
  Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

// Перебор вариантов детерминированный, чтобы падение воспроизводилось.
function randomText(seed, length) {
  const alphabet = [
    'a',
    'e',
    't',
    ' ',
    '.',
    '\n',
    'й',
    'ы',
    'о',
    '1',
    '😀',
    '中',
    'é',
    "'",
    's',
    '!',
  ];
  let state = seed;
  return Array.from({ length }, () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return alphabet[state % alphabet.length];
  }).join('');
}

describe('createBpeTokenizer', () => {
  it('uses the table built from the official Llama 4 vocabulary (TM-025)', async () => {
    expect(await sha256(table)).toBe(TABLE_SHA256);
  });

  it.each(REFERENCE)('counts %s like the reference tiktoken', (_, text, expected) => {
    expect(tokenizer.count(text)).toBe(expected);
  });

  it('counts a piece longer than 400 bytes in parts, never below the exact count (TM-024)', () => {
    // Точно — 1 251 токен; части по 400 байт не дают слияний через границу части.
    const count = tokenizer.count('!@#$%^&*'.repeat(250));
    expect(count).toBeGreaterThanOrEqual(1251);
    expect(count).toBeLessThanOrEqual(1251 * 1.01);
  });

  it.each([
    ['2000 random Cyrillic letters', randomText(7, 2000).replace(/[^йыо]/g, 'а')],
    ['1000 emoji', '😀'.repeat(1000)],
    ['2000 letters', 'a'.repeat(2000)],
    ['2000 punctuation marks', '!@#$%^&*'.repeat(250)],
  ])('counts the worst case "%s" within the CPU budget (TM-024)', (_, text) => {
    const started = performance.now();
    tokenizer.count(text);
    expect(performance.now() - started).toBeLessThan(100);
  });

  it('stops counting once the count is over upTo', () => {
    const text = 'Hello there. '.repeat(200);
    const capped = tokenizer.count(text, 100);
    expect(capped).toBeGreaterThan(100);
    expect(capped).toBeLessThan(tokenizer.count(text));
    expect(tokenizer.count('Hello', 100)).toBe(tokenizer.count('Hello'));
  });

  it('rejects a table of an unexpected format', () => {
    expect(() => createBpeTokenizer(new ArrayBuffer(16))).toThrow(/unexpected format/);
    expect(() => createBpeTokenizer(undefined)).toThrow(/missing/);
  });
});

describe('truncate', () => {
  it('returns the text unchanged when it fits', () => {
    expect(tokenizer.truncate('Hello there', 10)).toBe('Hello there');
  });

  it('cuts at a token boundary and keeps no more tokens than the limit (FR-48)', () => {
    const text = randomText(11, 600);
    expect(tokenizer.count(text)).toBeGreaterThan(80);
    for (const limit of [1, 5, 50, 80, 1000]) {
      const result = tokenizer.truncate(text, limit);
      expect(text.startsWith(result)).toBe(true);
      expect(tokenizer.count(result)).toBeLessThanOrEqual(limit);
      expect(tokenizer.count(result)).toBeGreaterThanOrEqual(
        Math.min(limit, tokenizer.count(text)) - 3,
      );
    }
  });

  it('drops an incomplete character instead of leaving a broken one (FM-028)', () => {
    // Эмодзи — два токена; на границе после первого остаётся неполная последовательность UTF-8.
    const result = tokenizer.truncate('😀😀😀', 3);
    expect(result).toBe('😀');
    expect(result).not.toContain('�');
  });

  it('returns an empty string for a zero limit', () => {
    expect(tokenizer.truncate('Hello', 0)).toBe('');
  });
});

describe('estimateTokens', () => {
  it.each(REFERENCE)('never underestimates %s (FR-53, TM-026)', (_, text) => {
    expect(estimateTokens(text)).toBeGreaterThanOrEqual(tokenizer.count(text));
  });

  it('counts UTF-8 bytes / 1.5 rounded up', () => {
    expect(estimateTokens('abc')).toBe(2);
    expect(estimateTokens('Привет')).toBe(8);
  });
});

describe('createEstimateTokenizer (FR-53)', () => {
  const estimate = createEstimateTokenizer();

  it('counts like estimateTokens', () => {
    expect(estimate.count('Привет')).toBe(estimateTokens('Привет'));
  });

  it('truncates by whole characters so the estimate fits the limit', () => {
    expect(estimate.truncate('abcdef', 2)).toBe('abc');
    expect(estimate.truncate('😀😀', 3)).toBe('😀');
    expect(estimate.truncate('short', 100)).toBe('short');
  });
});
