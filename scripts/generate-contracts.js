#!/usr/bin/env node
// Генерирует схемы Zod из OpenAPI-контрактов (CON-02): src/contracts/http/<name>.openapi.yaml
// → src/contracts/generated/<name>.js. Сгенерированные файлы вручную не изменяются.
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
const CONTRACTS = join(ROOT, 'src', 'contracts', 'http');
const GENERATED = join(ROOT, 'src', 'contracts', 'generated');
const SUFFIX = '.openapi.yaml';

const toCamelCase = (name) => name.charAt(0).toLowerCase() + name.slice(1);

function renderSchema(name, schema) {
  if (JSON.stringify(schema).includes('$ref')) {
    throw new Error(`Схема ${name}: $ref внутри схем пока не поддерживается генератором`);
  }
  const zod = jsonSchemaToZod(schema, { module: 'none' });
  return `export const ${toCamelCase(name)}Schema = ${zod};`;
}

async function renderContract(fileName) {
  const source = join(CONTRACTS, fileName);
  const document = load(readFileSync(source, 'utf8'));
  const schemas = document?.components?.schemas ?? {};
  const body = Object.entries(schemas)
    .map(([name, schema]) => renderSchema(name, schema))
    .join('\n\n');
  const text = [
    `// Сгенерировано scripts/generate-contracts.js из src/contracts/http/${fileName}.`,
    '// Не изменять вручную: изменить контракт и запустить npm run generate:contracts.',
    '',
    "import { z } from 'zod';",
    '',
    body,
    '',
  ].join('\n');
  const target = join(GENERATED, fileName.replace(SUFFIX, '.js'));
  const options = await resolveConfig(target);
  return { target, text: await format(text, { ...options, filepath: target }) };
}

async function main() {
  const isCheck = process.argv.includes('--check');
  const files = readdirSync(CONTRACTS).filter((name) => name.endsWith(SUFFIX));
  const outdated = [];
  for (const fileName of files) {
    const { target, text } = await renderContract(fileName);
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
