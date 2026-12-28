// Нарезка документа на чанки (FR-243, ADR-0019). Счётчик токенов передаётся снаружи: { count, truncate }.

import { findKeywords, createWordIndex } from './keywords.js';
import { splitBlocks, splitSections } from './split-text.js';

const sum = (pieces) => pieces.reduce((total, { tokens }) => total + tokens, 0);

// Кусок длиннее чанка режется по токенам: иначе он не поместился бы целиком нигде.
function fitPiece(piece, limit, tokenizer) {
  const parts = [];
  let rest = piece.text;
  let { separator } = piece;
  while (tokenizer.count(rest) > limit) {
    const head = tokenizer.truncate(rest, limit);
    if (!head) break;
    parts.push({ ...piece, text: head, separator });
    rest = rest.slice(head.length);
    separator = '';
  }
  return rest ? [...parts, { ...piece, text: rest, separator }] : parts;
}

// Место под заголовки таблиц: в чанке заголовок каждой таблицы один раз.
function headerTokens(pieces, tokenizer) {
  const headers = new Set(pieces.map(({ header }) => header).filter(Boolean));
  return [...headers].reduce((total, header) => total + tokenizer.count(`\n${header}`), 0);
}

function render(pieces) {
  let text = '';
  let shown = null;
  for (const { text: own, separator, header } of pieces) {
    if (header && header !== shown) text += `\n${header}`;
    shown = header ?? shown;
    text += separator + own;
  }
  return text.trim();
}

// Последние целые куски прошлого чанка, вместе не длиннее перекрытия.
function tail(pieces, overlap) {
  let start = pieces.length;
  let total = 0;
  while (start > 0 && total + pieces[start - 1].tokens <= overlap) {
    start -= 1;
    total += pieces[start].tokens;
  }
  return pieces.slice(start);
}

function packBlocks(blocks, { limit, overlap, tokenizer }) {
  const chunks = [];
  let current = [];
  let hasNew = false;
  const fits = (pieces) => sum(pieces) + headerTokens(pieces, tokenizer) <= limit;
  const close = () => {
    chunks.push(current);
    current = tail(current, overlap);
    hasNew = false;
  };
  const add = (pieces) => {
    if (hasNew && !fits([...current, ...pieces])) close();
    // Перекрытие уступает место новому тексту.
    while (current.length > 0 && !hasNew && !fits([...current, ...pieces])) {
      current = current.slice(1);
    }
    current = [...current, ...pieces];
    hasNew = true;
  };
  for (const { pieces } of blocks) {
    if (fits(pieces)) add(pieces);
    else pieces.forEach((piece) => add([piece]));
  }
  if (hasNew) chunks.push(current);
  return chunks;
}

// Блоки с числом токенов; длинные куски и заголовки, которые заняли бы весь чанк, разрезаны.
function measuredBlocks(lines, limit, tokenizer) {
  return splitBlocks(lines).map(({ pieces }) => ({
    pieces: pieces.flatMap((piece) => {
      const room = piece.header ? limit - tokenizer.count(`\n${piece.header}`) : limit;
      const isHeaderShort = room >= limit / 2;
      const own = isHeaderShort ? piece : { ...piece, header: undefined };
      return fitPiece(own, (isHeaderShort ? room : limit) - 1, tokenizer).map((part) => ({
        ...part,
        tokens: tokenizer.count(part.separator + part.text),
      }));
    }),
  }));
}

// → [{ position, section, text, tokens, keywords }]
export function chunkDocument({ text, fileName, chunkSize, overlap }, tokenizer) {
  const { title, sections } = splitSections(text, fileName);
  const words = createWordIndex(text);
  const parts = sections.flatMap(({ name, lines }) => {
    // Название документа и раздела — в каждом чанке, но не больше половины места.
    const head = tokenizer.truncate([title, name].filter(Boolean).join('\n'), chunkSize / 2);
    const limit = chunkSize - tokenizer.count(`${head}\n\n`);
    const blocks = measuredBlocks(lines, limit, tokenizer);
    return packBlocks(blocks, { limit, overlap, tokenizer }).map((pieces) => ({
      section: name,
      text: `${head}\n\n${render(pieces)}`,
      keywords: findKeywords(name, render(pieces), words),
    }));
  });
  const chunks = parts.length > 0 ? parts : [{ section: '', text: title, keywords: [] }];
  return chunks.map((chunk, index) => ({
    position: index + 1,
    ...chunk,
    tokens: tokenizer.count(chunk.text),
  }));
}
