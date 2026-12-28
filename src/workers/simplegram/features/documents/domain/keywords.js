// Ключевые слова чанка (FR-244): слова заголовка раздела, имена с большой буквы, обозначения с цифрами.
// Выделяет код, а не модель: это бесплатно и всегда даёт один и тот же результат (ADR-0019).

const MAX_KEYWORDS = 30;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’/-]*/gu;
const NAME_PART = String.raw`\p{Lu}[\p{L}\p{N}'’/-]*`;
// Слова одного имени стоят в одной строке: перенос разделяет пункты списка.
const NAMES = new RegExp(`${NAME_PART}(?:[ ](?:(?:of|the)[ ]){0,2}${NAME_PART})*`, 'gu');
// MC80A, T-65B, AT-AT 3: буквы и цифры в одном слове. Размеры вроде «120m» начинаются с цифры.
const CODES = /\p{Lu}[\p{L}/-]*\d[\p{L}\p{N}/-]*/gu;
const STOP_WORDS = new Set(
  (
    'a an and are as at be but by for from he her his i if in into is it its no not of on or she so ' +
    'that the their them then there these they this those to was we were what when where which who ' +
    'why will with you your about after before me my our out over up us would'
  ).split(' '),
);

const clean = (word) => word.replace(/['’](s)?$/u, '').replace(/[-/]+$/, '');

// Слова, которые в документе встречаются с маленькой буквы: «Later» в начале фразы — не имя.
export function createWordIndex(text) {
  const words = text.match(WORD) ?? [];
  return new Set(words.filter((word) => word === word.toLowerCase()));
}

// Служебное слово в начале фразы отрезается: «The Death Star» → «Death Star».
function trimName(name, commonWords) {
  const parts = name.split(' ');
  const isCommon = (word) => STOP_WORDS.has(word.toLowerCase());
  while (parts.length > 0 && isCommon(parts[0])) parts.shift();
  if (parts.length === 1 && commonWords.has(parts[0].toLowerCase())) return '';
  return clean(parts.join(' '));
}

export function findKeywords(section, text, commonWords) {
  const heading = (section.match(WORD) ?? []).filter(
    (word) => word.length > 1 && !STOP_WORDS.has(word.toLowerCase()),
  );
  const names = (text.match(NAMES) ?? []).map((name) => trimName(name, commonWords));
  const found = new Map();
  for (const word of [...heading.map(clean), ...(text.match(CODES) ?? []), ...names]) {
    const key = word.toLowerCase();
    if (word.length > 1 && !found.has(key)) found.set(key, word);
  }
  return [...found.values()].slice(0, MAX_KEYWORDS);
}
