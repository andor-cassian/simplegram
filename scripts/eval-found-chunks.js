#!/usr/bin/env node
// Что делать с найденными чанками в следующем сообщении (ДЗ 7, раздел 6): сравнение четырёх способов на
// настоящей базе и модели. База сайта только читается. Запускается вручную, тратит нейроны.
//
// none   — прежние чанки забыты, поиск по вопросу (как в спринте 12);
// all    — то же, и прежние чанки стоят в контексте перед прежним вопросом;
// server — номера прежних чанков добавлены к найденным до оценки моделью;
// reply  — чанки забыты, текст поиска собирает код сайта: вопрос без имени ищется вместе с прежним
//          вопросом и ответом чата (docs/specs/follow-up-search.md).
//
// Запуск: node scripts/eval-found-chunks.js [--variants reply] [--runs 2] [--limit 900] [--port 8795]
//         [--search-only 1]

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { argument, neuronsOf, root, sleep } from './eval-server.js';

const limit = Number(argument('--limit', '900'));
const port = Number(argument('--port', '8795'));
const searchOnly = argument('--search-only', '') !== '';
const variants = argument('--variants', 'none,all,server,reply').split(',');
const runs = Number(argument('--runs', '1'));
const read = (...path) => readFileSync(join(root, 'src', ...path), 'utf8');
const cases = JSON.parse(read('evals', 'found-chunks.json'));
const source = join(root, 'src').replaceAll('\\', '/');
const features = `${source}/workers/simplegram/features`;

const WORKER = `
import { searchDocuments } from '${features}/documents/application/search-documents.js';
import { createSearchStore } from '${features}/documents/adapters/search-store.js';
import { embedTexts } from '${features}/documents/adapters/embedding-model.js';
import { rerankTexts } from '${features}/documents/adapters/reranker-model.js';
import { LLAMA_4_SCOUT } from '${features}/web-chat/adapters/models/llama-4-scout/llama-4-scout.js';
import { buildReplyMessages } from '${features}/web-chat/domain/conversation-context.js';
import { documentsContent, searchText, selectDocuments } from '${features}/web-chat/domain/document-recall.js';
import { estimateTokens } from '${source}/platform/tokenizer/estimate.js';
import { getLlama4Tokenizer } from '${source}/platform/tokenizer/llama4.js';

const LIMIT = 1000;
const count = (text) => { try { return getLlama4Tokenizer({}).count(text); } catch { return estimateTokens(text); } };

async function search(env, query, extraIds = []) {
  const store = createSearchStore({ db: env.DOCUMENTS, vectors: env.DOCUMENT_VECTORS });
  let rerankTokens = 0;
  const result = await searchDocuments(query, {
    store: { ...store, findByVector: async (v) => [...new Set([...(await store.findByVector(v)), ...extraIds])] },
    embed: async (text) => (await embedTexts(env.AI, [text])).vectors[0],
    rerank: (text, chunks, texts) => {
      rerankTokens = chunks.reduce((sum, { tokens }) => sum + tokens + count(text), 0);
      return rerankTexts(env.AI, text, texts);
    },
  });
  const { chunks } = selectDocuments(result.chunks, LIMIT, count);
  return { chunks, failures: result.failures, rerankTokens };
}

async function find(env, { text, reply, next }, variants) {
  const window = [{ text, reply }];
  const site = searchText(next, window);
  // Прежний способ (спринт 12): без ответа чата.
  const plain = site === next ? next : text + ' ' + next;
  const isAsked = (...names) => names.some((name) => variants.includes(name));
  const before = isAsked('all', 'server') ? await search(env, text) : { chunks: [], failures: [] };
  const [none, server, byReply] = await Promise.all([
    isAsked('none', 'all') && search(env, plain),
    isAsked('server') && search(env, plain, before.chunks.map(({ id }) => id)),
    isAsked('reply') && search(env, site),
  ]);
  return { before, none, all: none, server, reply: byReply };
}

function promptFor({ text, reply, next }, before, chunks) {
  const messages = buildReplyMessages({
    systemPrompt: LLAMA_4_SCOUT.systemPrompt, pinned: '', summary: '', window: [{ text, reply }],
    documents: chunks.length > 0 ? documentsContent(chunks) : '', question: next,
  });
  if (before.length > 0) messages.splice(1, 0, { role: 'user', content: documentsContent(before) }, { role: 'assistant', content: 'Noted.' });
  return messages;
}

export default { async fetch(request, env) {
  if (request.method !== 'POST') return new Response('ok');
  try {
    const { action, item, before, chunks, variants } = await request.json();
    if (action === 'find') return Response.json(await find(env, item, variants));
    const input = LLAMA_4_SCOUT.buildInput(
      { kind: 'reply', messages: promptFor(item, before, chunks) }, { maxTokens: 200, temperature: 0.3 });
    return Response.json(await env.AI.run(LLAMA_4_SCOUT.address, input));
  } catch (error) { return Response.json({ error: String(error?.stack ?? error) }); }
} };`;

const CONFIG = `name = "found-chunks-eval"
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
[[rules]]
type = "Text"
globs = ["**/*.md"]
fallthrough = false
[[rules]]
type = "Data"
globs = ["**/*.bin"]
fallthrough = false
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

let spent = 0;
async function call(base, body) {
  if (spent >= limit) throw new Error(`Limit of ${limit} neurons is reached`);
  const result = await (await fetch(base, { method: 'POST', body: JSON.stringify(body) })).json();
  if (result.error) throw new Error(result.error);
  return result;
}

// Цена поиска с запасом: по Cloudflare на вопрос уходит около 3 нейронов.
const SEARCH_NEURONS = 3;
const idsOf = (chunks) => chunks.map(({ id }) => id).join();

async function compare(base, item, run) {
  const found = await call(base, { action: 'find', item, variants });
  spent += variants.length * SEARCH_NEURONS;
  const answers = new Map();
  for (const variant of variants) {
    const { chunks, failures } = found[variant];
    const before = variant === 'all' ? found.before.chunks : [];
    const seen = [...before, ...chunks];
    const row = {
      next: item.next,
      variant,
      run,
      hasFact: item.fact ? seen.some(({ text }) => new RegExp(item.fact).test(text)) : null,
      chunks: chunks.length,
      documentTokens: seen.reduce((sum, { tokens }) => sum + tokens, 0),
      failures: failures.length,
    };
    if (!searchOnly && item.answer) {
      // Тот же контекст второй раз не проверяется.
      const key = `${idsOf(before)}|${idsOf(chunks)}`;
      if (!answers.has(key)) {
        const result = await call(base, { action: 'ask', item, before, chunks });
        const neurons = neuronsOf(result.usage.prompt_tokens, result.usage.completion_tokens);
        spent += neurons;
        const { reply } =
          typeof result.response === 'string' ? JSON.parse(result.response) : result.response;
        answers.set(key, {
          reply,
          neurons: Math.round(neurons),
          isRight: new RegExp(item.answer).test(reply),
        });
      }
      Object.assign(row, answers.get(key));
    }
    console.log(JSON.stringify(row));
  }
}

const dir = mkdtempSync(join(tmpdir(), 'simplegram-found-'));
const { server, base } = await startWorker(dir);
try {
  for (let run = 1; run <= runs; run += 1) {
    for (const item of cases) await compare(base, item, run);
  }
} catch (error) {
  console.error(`Stopped: ${error.message}`);
  process.exitCode = 1;
} finally {
  server.kill();
  await sleep(1000);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  console.log(`${Math.round(spent)} neurons`);
}
