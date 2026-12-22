#!/usr/bin/env node
// Генерирует схемы Zod из контрактов (CON-02). Сгенерированные файлы вручную не изменяются.
//   src/contracts/http/<name>.openapi.yaml → src/contracts/generated/<name>.js (все components.schemas)
//   src/contracts/llm/<name>.schema.json   → src/contracts/generated/<name>.js (одна схема, имя из title)
//   src/contracts/tools/<name>.tool.json   → src/contracts/generated/<name>.js (вход инструмента, имя из input.title)
//
// Запуск:
//   node scripts/generate-contracts.js          перегенерировать
//   node scripts/generate-contracts.js --check  проверить, что сгенерированное совпадает с контрактом, для CI

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from 'js-yaml';
import { jsonSchemaToZod } from 'json-schema-to-zod';
import { format, resolveConfig } from 'prettier';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const CONTRACTS = join(ROOT, 'src', 'contracts');
const GENERATED = join(CONTRACTS, 'generated');

// Источник контрактов: папка, окончание имени файла, извлечение именованных схем из документа.
const SOURCES = [
  {
    folder: 'http',
    suffix: '.openapi.yaml',
    schemasOf: (text) => Object.entries(load(text)?.components?.schemas ?? {}),
  },
  {
    folder: 'llm',
    suffix: '.schema.json',
    schemasOf: (text) => {
      const schema = JSON.parse(text);
      if (!schema.title) throw new Error('У схемы structured output должно быть поле title');
      const { title } = schema;
      delete schema.$schema;
      delete schema.title;
      return [[title, schema]];
    },
  },
  {
    folder: 'tools',
    suffix: '.tool.json',
    schemasOf: (text) => {
      const { input } = JSON.parse(text);
      if (!input?.title) throw new Error('У входа инструмента должно быть поле input.title');
      const { title, ...schema } = input;
      return [[title, schema]];
    },
  },
];

const toCamelCase = (name) => name.charAt(0).toLowerCase() + name.slice(1);

function renderSchema(name, schema) {
  if (JSON.stringify(schema).includes('$ref')) {
    throw new Error(`Схема ${name}: $ref внутри схем пока не поддерживается генератором`);
  }
  const zod = jsonSchemaToZod(schema, { module: 'none' });
  return `export const ${toCamelCase(name)}Schema = ${zod};`;
}

async function renderContract(source, fileName) {
  const relativePath = `src/contracts/${source.folder}/${fileName}`;
  const schemas = source.schemasOf(readFileSync(join(CONTRACTS, source.folder, fileName), 'utf8'));
  const body = schemas.map(([name, schema]) => renderSchema(name, schema)).join('\n\n');
  const text = [
    `// Сгенерировано scripts/generate-contracts.js из ${relativePath}.`,
    '// Не изменять вручную: изменить контракт и запустить npm run generate:contracts.',
    '',
    "import { z } from 'zod';",
    '',
    body,
    '',
  ].join('\n');
  const target = join(GENERATED, fileName.replace(source.suffix, '.js'));
  const options = await resolveConfig(target);
  return { target, text: await format(text, { ...options, filepath: target }) };
}

async function renderAll() {
  const rendered = [];
  for (const source of SOURCES) {
    const folder = join(CONTRACTS, source.folder);
    if (!existsSync(folder)) continue;
    const files = readdirSync(folder).filter((name) => name.endsWith(source.suffix));
    for (const fileName of files) rendered.push(await renderContract(source, fileName));
  }
  return rendered;
}

async function main() {
  const isCheck = process.argv.includes('--check');
  const outdated = [];
  for (const { target, text } of await renderAll()) {
    const current = existsSync(target) ? readFileSync(target, 'utf8') : null;
    if (current === text) continue;
    if (isCheck) {
      outdated.push(target);
    } else {
      mkdirSync(GENERATED, { recursive: true });
      writeFileSync(target, text);
      console.log(`Обновлено: ${target}`);
    }
  }
  if (outdated.length > 0) {
    console.error(`Схемы устарели, запустите npm run generate:contracts:\n${outdated.join('\n')}`);
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
