// Нормализация вопроса для полнотекстового поиска (docs/specs/document-answers.md, FR-249, FR-251).
// Чистые функции. В выражение попадают только буквы и цифры, и передаётся оно в SQL параметром,
// поэтому кавычки и операторы FTS5 из вопроса ничего не меняют (SEC-04).

const MIN_WORD_LENGTH = 2;
const MAX_WORDS = 16;
const HAS_DIGIT = /\d/;
// Слова вопроса, а не ответа: по ним нашлись бы случайные чанки.
const STOP_WORDS = new Set(
  (
    'a an and any are as at be been but by can could did do does for from had has have he hello her ' +
    'hey hi him his how i if in into is it its know long many me much my name no not of ok on or ' +
    'our please she so some tell than thank thanks that the their them then there these they this ' +
    'those to us was we were what when where which who whom whose why will with would yes you your'
  ).split(' '),
);

export const normalizeQuery = (query) => query.replace(/\s+/gu, ' ').trim();

// Слова запроса без служебных и повторов. Разбор тот же, что у индекса: «TIE/ln» — это tie и ln.
export function queryWords(query) {
  const words = normalizeQuery(query)
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => (word.length >= MIN_WORD_LENGTH || HAS_DIGIT.test(word)) && word);
  return [...new Set(words)].filter((word) => !STOP_WORDS.has(word)).slice(0, MAX_WORDS);
}

// Обозначение ищется и как начало слова: «MC80» находит «MC80A».
export const matchWords = (words) =>
  words.map((word) => (HAS_DIGIT.test(word) ? `"${word}"*` : `"${word}"`)).join(' OR ');
