#!/usr/bin/env node
// Строит docs/engineering/README.md из заголовков правил и проверяет ссылки на ID.
//
// Запуск:
//   node scripts/build-engineering-index.js          обновить индекс
//   node scripts/build-engineering-index.js --check  проверить без записи, для CI

import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'docs', 'engineering');
const INDEX = join(DOCS, 'README.md');
const SKIP_DIRS = new Set(['.git', 'node_modules', '.wrangler', 'coverage']);

const ORDER = [
  'PROCESS.md',
  'REQUIREMENTS.md',
  'ARCHITECTURE.md',
  'AI.md',
  'FRONTEND.md',
  'QUALITY.md',
  'SECURITY.md',
  'OPERATIONS.md',
  'AUDIT.md',
];
const PREFIXES =
  'P|REQ|CON|ARCH|CODE|BE|AI|UI|UX|A11Y|PERF|SEO|TEST|EVAL|SEC|OBS|DEL|DOC|DOR|DOD|DEV|TOK|AUD';
const RULE = new RegExp(`^(?:###|- \\[ \\])\\s+((?:${PREFIXES})-\\d{2})\\.\\s+(.+?)\\s*$`);
const THRESHOLD = /^\|\s*(T-[A-Z0-9-]+)\s*\|\s*([^|]+?)\s*\|/;
const RULE_REF = new RegExp(`\\b((?:${PREFIXES})-\\d{2})\\b`, 'g');
const THRESHOLD_REF = /\b(T-[A-Z][A-Z0-9-]*[A-Z0-9])\b/g;

const readLines = (path) => readFileSync(path, 'utf8').split('\n');

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readTitle(path) {
  const heading = readLines(path).find((line) => line.startsWith('# '));
  return heading ? heading.slice(2).trim() : path;
}

function collectRules() {
  const rules = new Map();
  const thresholds = new Map();
  const sections = [];
  for (const name of ORDER) {
    const path = join(DOCS, name);
    if (!existsSync(path)) fail(`Нет файла ${relative(ROOT, path)}`);
    const items = [];
    for (const line of readLines(path)) {
      const match = RULE.exec(line);
      if (!match) continue;
      const [, id, text] = match;
      if (rules.has(id)) fail(`Повторный ID ${id} в ${name}`);
      rules.set(id, name);
      items.push([id, text]);
    }
    sections.push({ name, title: readTitle(path), items });
  }
  for (const line of readLines(join(DOCS, 'THRESHOLDS.md'))) {
    const match = THRESHOLD.exec(line);
    if (match && match[1] !== 'ID') thresholds.set(match[1], match[2]);
  }
  return { sections, rules, thresholds };
}

function renderIndex(sections, thresholds) {
  const out = [
    '# Индекс правил',
    '',
    'Файл создаётся скриптом `scripts/build-engineering-index.js`. Не редактировать вручную.',
    '',
    '| Файл | Содержание |',
    '| --- | --- |',
    '| [TERMINOLOGY.md](TERMINOLOGY.md) | Термины |',
    '| [THRESHOLDS.md](THRESHOLDS.md) | Пороговые значения |',
    ...sections.map(({ name, title }) => `| [${name}](${name}) | ${title} |`),
  ];
  for (const { name, title, items } of sections) {
    out.push('', `## [${title}](${name})`, '', '| ID | Правило |', '| --- | --- |');
    out.push(...items.map(([id, text]) => `| ${id} | ${text} |`));
  }
  out.push('', '## [Пороговые значения](THRESHOLDS.md)', '', '| ID | Метрика |', '| --- | --- |');
  out.push(...[...thresholds].map(([id, text]) => `| ${id} | ${text} |`));
  return out.join('\n') + '\n';
}

function* markdownFiles(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* markdownFiles(path);
    else if (entry.name.endsWith('.md')) yield path;
  }
}

function findUnknownRefs(rules, thresholds) {
  const errors = [];
  for (const path of markdownFiles(ROOT)) {
    if (path === INDEX) continue;
    const text = readFileSync(path, 'utf8');
    const file = relative(ROOT, path);
    for (const ref of new Set([...text.matchAll(RULE_REF)].map((m) => m[1]))) {
      if (!rules.has(ref)) errors.push(`${file}: неизвестное правило ${ref}`);
    }
    for (const ref of new Set([...text.matchAll(THRESHOLD_REF)].map((m) => m[1]))) {
      if (!thresholds.has(ref)) errors.push(`${file}: неизвестный порог ${ref}`);
    }
  }
  return errors.sort();
}

function main() {
  const { sections, rules, thresholds } = collectRules();
  const content = renderIndex(sections, thresholds);
  const errors = findUnknownRefs(rules, thresholds);
  if (process.argv.includes('--check')) {
    const current = existsSync(INDEX) ? readFileSync(INDEX, 'utf8') : '';
    if (current !== content) errors.push('docs/engineering/README.md устарел, запустите скрипт');
  } else {
    writeFileSync(INDEX, content, 'utf8');
  }
  errors.forEach((error) => console.log(error));
  console.log(`Правил: ${rules.size}, порогов: ${thresholds.size}, ошибок: ${errors.length}`);
  process.exit(errors.length ? 1 : 0);
}

main();
