// Текст → разделы → блоки → куски (FR-243). Кусок — строка списка, строка таблицы или предложение:
// меньше него чанк не режется, если кусок сам помещается в чанк.

const TITLE = /^#\s+(.+?)\s*#*$/;
const SECTION = /^##\s+(.+?)\s*#*$/;
const SUBHEADING = /^#{3,6}\s/;
const LIST_ITEM = /^\s*([-*+]|\d+[.)])\s/;
const TABLE_ROW = /^\s*\|/;
const TABLE_DIVIDER = /^\s*\|?[\s:|-]*-[\s:|-]*$/;
const SENTENCE_END = /(?<=[.!?…]["'”’)]?)\s+(?=[\p{Lu}\p{N}"'“‘(])/u;

const withoutExtension = (name) => name.replace(/\.[^.]+$/, '');

// { title, sections: [{ name, lines }] }. Без «#» название документа — имя файла.
export function splitSections(text, fileName) {
  let title = null;
  const sections = [{ name: '', lines: [] }];
  for (const line of text.split('\n')) {
    const heading = SECTION.exec(line);
    const documentTitle = title === null && TITLE.exec(line);
    if (heading) sections.push({ name: heading[1], lines: [] });
    else if (documentTitle) title = documentTitle[1];
    else sections.at(-1).lines.push(line);
  }
  return {
    title: title ?? withoutExtension(fileName),
    sections: sections.filter(({ lines }) => lines.some((line) => line.trim())),
  };
}

const kindOf = (line) => {
  if (SUBHEADING.test(line)) return 'subheading';
  if (TABLE_ROW.test(line)) return 'table';
  return LIST_ITEM.test(line) ? 'item' : 'text';
};

// Строка продолжает блок: абзац и перенос внутри пункта списка — одна мысль, таблица — все её строки.
const continues = (block, kind) =>
  kind === 'table' ? block.kind === 'table' : kind === 'text' && block.kind !== 'table';

function groupLines(lines) {
  const blocks = [];
  let open = null;
  for (const line of lines) {
    if (!line.trim()) {
      open = null;
      continue;
    }
    const kind = kindOf(line);
    if (open && continues(open, kind)) open.lines.push(line);
    else blocks.push((open = { kind, lines: [line] }));
    if (kind === 'subheading') open = null;
  }
  return blocks;
}

function tablePieces(lines) {
  const hasHeader = lines.length > 2 && TABLE_DIVIDER.test(lines[1]);
  if (!hasHeader) return lines.map((text) => ({ text, separator: '\n' }));
  const header = lines.slice(0, 2).join('\n');
  return lines.slice(2).map((text) => ({ text, separator: '\n', header }));
}

const sentencePieces = (lines) =>
  lines
    .join('\n')
    .split(SENTENCE_END)
    .map((text, index) => ({ text, separator: index === 0 ? '\n' : ' ' }));

// Блоки раздела: { pieces: [{ text, separator, header? }] }. Подзаголовок остаётся со следующим блоком.
export function splitBlocks(lines) {
  const blocks = [];
  let subheadings = [];
  for (const { kind, lines: own } of groupLines(lines)) {
    if (kind === 'subheading') {
      subheadings.push({ text: own[0], separator: '\n' });
      continue;
    }
    const pieces = kind === 'table' ? tablePieces(own) : sentencePieces(own);
    blocks.push({ pieces: [...subheadings, ...pieces] });
    subheadings = [];
  }
  if (subheadings.length > 0) blocks.push({ pieces: subheadings });
  return blocks;
}
