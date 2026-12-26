// Язык ответа модели для ручной проверки (docs/specs/answer-language.md, NFR-47). Грубая оценка
// по письменности и частым словам: набор состоит из коротких ответов на известных языках.

const COMMON_WORDS = {
  en: ['the', 'is', 'are', 'and', 'of', 'to', 'you', 'can', 'how', 'your', 'it', 'help', 'i'],
  es: ['el', 'la', 'es', 'de', 'un', 'una', 'que', 'y', 'los', 'para', 'en', 'se'],
  de: ['der', 'die', 'das', 'ist', 'und', 'ein', 'eine', 'wird', 'in', 'den', 'mit', 'einem'],
  fr: ['le', 'la', 'est', 'et', 'les', 'des', 'une', 'un', 'du', 'que', 'à', 'en'],
};
const CYRILLIC = new Set(['ru', 'uk']);
// В ответе на кириллице допустимы названия и команды латиницей.
const MIN_CYRILLIC_SHARE = 0.6;
const MIN_LATIN_SHARE = 0.9;

const count = (text, pattern) => (text.match(pattern) ?? []).length;

function commonWords(text, language) {
  const words = text.toLowerCase().split(/[^\p{L}]+/u);
  return words.filter((word) => COMMON_WORDS[language].includes(word)).length;
}

export function isReplyIn(language, reply) {
  const letters = count(reply, /\p{L}/gu);
  if (letters === 0) return false;
  if (CYRILLIC.has(language)) {
    const share = count(reply, /\p{Script=Cyrillic}/gu) / letters;
    const isUkrainian = /[іїєґ]/i.test(reply);
    return share >= MIN_CYRILLIC_SHARE && isUkrainian === (language === 'uk');
  }
  if (count(reply, /\p{Script=Latin}/gu) / letters < MIN_LATIN_SHARE) {
    // Английский ответ может цитировать слово из вопроса на другом языке.
    if (language !== 'en' || count(reply, /\p{Script=Latin}/gu) / letters < 0.7) return false;
  }
  const own = commonWords(reply, language);
  return Object.keys(COMMON_WORDS).every((other) => commonWords(reply, other) <= own);
}
