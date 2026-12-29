#!/usr/bin/env node
// Проверка поиска по документам на настоящей базе (docs/specs/document-answers.md, NFR-75…NFR-77).
// Только читает: D1, Vectorize и модели поиска. Сравнивает два порядка: переранжирование векторного
// списка до объединения (как в задании) и общего списка после него (ADR-0019); site — порядок, который
// отдаёт сайт, вместе с порогом и правилом имён (docs/specs/name-search.md). Запускается вручную,
// в npm run check не входит: тратит нейроны, около 2 на вопрос.
//
// Запуск: node scripts/eval-search.js [--questions name-search] [--port 8797] [--out файл.json]

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { argument, root, sleep } from './eval-server.js';
import {
  mergeByRank,
  sortByScore,
} from '../src/workers/simplegram/features/documents/domain/merge-results.js';

const port = Number(argument('--port', '8797'));
const out = argument('--out', join(tmpdir(), 'simplegram-eval-search.json'));
const questionsName = argument('--questions', 'document-search');
const TOP = 5;
const features = join(root, 'src/workers/simplegram/features').replaceAll('\\', '/');
const { questions, unrelated } = JSON.parse(
  readFileSync(join(root, 'src', 'evals', `${questionsName}.json`), 'utf8'),
);

// Каждый шаг берётся из кода сайта, наружу отдаются и промежуточные списки.
const WORKER = `
import { searchDocuments } from '${features}/documents/application/search-documents.js';
import { createSearchStore } from '${features}/documents/adapters/search-store.js';
import { embedTexts } from '${features}/documents/adapters/embedding-model.js';
import { rerankTexts } from '${features}/documents/adapters/reranker-model.js';
export default { async fetch(request, env) {
  if (request.method !== 'POST') return new Response('ok');
  const store = createSearchStore({ db: env.DOCUMENTS, vectors: env.DOCUMENT_VECTORS });
  const seen = { vector: [], text: [], scores: [] };
  const startedAt = Date.now();
  const result = await searchDocuments(await request.text(), {
    store: {
      ...store,
      findByVector: async (v) => (seen.vector = await store.findByVector(v)),
      findByWords: async (e) => (seen.text = await store.findByWords(e)),
    },
    embed: async (query) => {
      const embedded = await embedTexts(env.AI, [query]);
      if (!embedded.ok) throw new Error(embedded.errorMessage);
      return embedded.vectors[0];
    },
    rerank: async (query, chunks, texts) => {
      const scores = await rerankTexts(env.AI, query, texts);
      seen.scores = chunks.map((chunk, index) => ({ ...chunk, score: scores[index] }));
      return scores;
    },
  });
  return Response.json({ ...seen, result: result.chunks.map(({ id }) => id), status: result.status, failures: result.failures, ms: Date.now() - startedAt });
} };`;

const CONFIG = `name = "search-eval"
main = "index.js"
compatibility_date = "2026-12-01"
[ai]
binding = "AI"
remote = true
[[d1_databases]]
binding = "DOCUMENTS"
database_name = "stellargram-documents"
database_id = "e0e17e9a-2402-48bb-9e15-f0f3c590ad40"
remote = true
[[vectorize]]
binding = "DOCUMENT_VECTORS"
index_name = "stellargram-documents"
remote = true
`;

async function startWorker(dir) {
  writeFileSync(join(dir, 'index.js'), WORKER);
  writeFileSync(join(dir, 'wrangler.toml'), CONFIG);
  const bin = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const server = spawn(process.execPath, [bin, 'dev', '--port', String(port)], {
    cwd: dir,
    env: { ...process.env, WRANGLER_REGISTRY_PATH: join(dir, 'registry') },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const base = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const response = await fetch(base).catch(() => null);
    if (response?.ok) return { server, base };
    await sleep(1000);
  }
  server.kill();
  throw new Error('wrangler dev did not start');
}

const search = async (base, text) => (await fetch(base, { method: 'POST', body: text })).json();

function orders({ vector, text, scores, result }) {
  const byId = new Map(scores.map((chunk) => [chunk.id, chunk.score]));
  const merged = mergeByRank(vector, text);
  return {
    rerankFirst: mergeByRank(sortByScore(vector, byId), text),
    rerankLast: sortByScore(merged, byId),
    noRerank: merged,
    site: result,
  };
}

// Место нужного чанка в каждом порядке, с единицы; null — не найден.
function places(found, { section, chunk }) {
  const byId = new Map(found.scores.map((entry) => [entry.id, entry]));
  const isRight = (id) => {
    const entry = byId.get(id);
    return (
      Boolean(entry) &&
      new RegExp(chunk).test(entry.text) &&
      (!section || entry.section.includes(section))
    );
  };
  const place = (order) => {
    const index = order.findIndex(isRight);
    return index < 0 ? null : index + 1;
  };
  const row = Object.fromEntries(
    Object.entries(orders(found)).map(([name, order]) => [name, place(order)]),
  );
  const score = Math.max(...found.scores.filter(({ id }) => isRight(id)).map((e) => e.score), 0);
  return { ...row, score };
}

// По четыре запроса сразу: быстрее, а время поиска при этом почти не искажается.
async function inBatches(items, task) {
  for (let start = 0; start < items.length; start += 4) {
    await Promise.all(items.slice(start, start + 4).map(task));
  }
}

const round = (value) => Math.round(value * 1000) / 1000;
const dir = mkdtempSync(join(tmpdir(), 'simplegram-search-'));
const { server, base } = await startWorker(dir);
const rows = [];
try {
  await inBatches(questions, async (question) => {
    const found = await search(base, question.text);
    const tokens = found.scores.reduce((sum, chunk) => sum + chunk.tokens, 0);
    const row = { text: question.text, ...places(found, question), ms: found.ms, tokens };
    rows.push({ ...row, found });
    console.log(JSON.stringify({ ...row, score: round(row.score), failures: found.failures }));
  });
  await inBatches(unrelated, async (text) => {
    const found = await search(base, text);
    const best = Math.max(0, ...found.scores.map(({ score }) => score));
    rows.push({ text, best, found });
    const chunks = found.result.length;
    console.log(JSON.stringify({ text, best: round(best), chunks, failures: found.failures }));
  });
  for (const name of ['rerankFirst', 'rerankLast', 'noRerank', 'site']) {
    const hits = rows.filter((row) => row[name] && row[name] <= TOP).length;
    console.log(`${name}: ${hits} of ${questions.length} in the first ${TOP}`);
  }
} finally {
  server.kill();
  await sleep(1000);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  writeFileSync(out, JSON.stringify(rows, null, 2));
  console.log(out);
}
