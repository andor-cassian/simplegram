// Модульные тесты нарезки и ключевых слов (FR-243, FR-244). Токен здесь — слово: числа легко проверить.

import { describe, expect, it } from 'vitest';
import { chunkDocument } from './chunk-document.js';
import { createWordIndex, findKeywords } from './keywords.js';

const words = (text) => text.match(/\S+/g) ?? [];
const tokenizer = {
  count: (text) => words(text).length,
  truncate: (text, max) => new RegExp(`^(?:\\s*\\S+){0,${Math.floor(max)}}`).exec(text)[0],
};
const chunk = (text, chunkSize = 20, overlap = 0) =>
  chunkDocument({ text, fileName: 'ships.md', chunkSize, overlap }, tokenizer);
const sentence = (name, length = 8) => `${name} ${'word '.repeat(length - 2)}end.`;

describe('chunkDocument', () => {
  it('без заголовков название документа — имя файла', () => {
    expect(chunk('just a text.')).toEqual([
      { position: 1, section: '', text: 'ships\n\njust a text.', tokens: 4, keywords: [] },
    ]);
  });

  it('документ из одного заголовка — один чанк, а не ноль', () => {
    expect(chunk('# Only title')).toMatchObject([{ text: 'Only title' }]);
  });

  it('длинный раздел делится по предложениям, чанки не длиннее предела', () => {
    const text = `# T\n## S\n${['A', 'B', 'C', 'D'].map((name) => sentence(name)).join(' ')}`;
    const chunks = chunk(text);
    expect(chunks.map(({ text: own }) => own.match(/\b[A-D]\b/g).join(''))).toEqual(['AB', 'CD']);
    expect(chunks.every(({ tokens }) => tokens <= 20)).toBe(true);
  });

  it('перекрытие — последние целые куски прошлого чанка', () => {
    const text = `# T\n## S\n${['A', 'B', 'C'].map((name) => `- ${sentence(name, 7)}`).join('\n')}`;
    const chunks = chunk(text, 20, 8);
    expect(chunks.map(({ text: own }) => own.match(/\b[A-C]\b/g).join(''))).toEqual(['AB', 'BC']);
  });

  it('у каждой части таблицы есть её заголовок', () => {
    const rows = ['one', 'two', 'three', 'four'].map((name) => `| ${name} | 1 |`).join('\n');
    const chunks = chunk(`# T\n## S\n| Ship | Crew |\n| --- | --- |\n${rows}`, 23);
    expect(chunks.map(({ text: own }) => own.match(/one|two|three|four/g))).toEqual([
      ['one', 'two'],
      ['three', 'four'],
    ]);
    for (const { text } of chunks) expect(text).toContain('| Ship | Crew |\n| --- | --- |\n|');
  });

  it('подзаголовок остаётся с текстом под ним', () => {
    const text = `# T\n## S\n${sentence('A', 14)}\n\n### Crew\n\n${sentence('B', 10)}`;
    const chunks = chunk(text);
    expect(chunks[1].text).toMatch(/### Crew\nB word/);
  });

  it('предложение длиннее чанка режется, текст не теряется', () => {
    const long = Array.from({ length: 50 }, (_, index) => `w${index}`);
    const chunks = chunk(`# T\n## S\n${long.join(' ')}`);
    expect(chunks.flatMap(({ text }) => text.match(/w\d+/g))).toEqual(long);
    expect(chunks.every(({ tokens }) => tokens <= 20)).toBe(true);
  });
});

describe('findKeywords', () => {
  const find = (section, text) => findKeywords(section, text, createWordIndex(text));

  it('слова заголовка, имена и обозначения; повторов нет', () => {
    const found = find(
      'The Mon Calamari cruisers',
      'The MC80A was built by Mon Calamari. MC80A is big.',
    );
    expect(found).toEqual(['Mon', 'Calamari', 'cruisers', 'MC80A', 'Mon Calamari']);
  });

  it('обычное слово в начале фразы — не имя', () => {
    expect(find('', 'Later Luthen left. He came later. The Death Star was built.')).toEqual([
      'Later Luthen',
      'Death Star',
    ]);
    expect(find('', 'Later they left. They came later.')).toEqual([]);
  });
});
