#!/usr/bin/env node
// Ответы моделей чата по одним и тем же чанкам. Чанки ищутся один раз и вместе с ответами хранятся
// в файле --out: повторный запуск продолжает с места остановки. База сайта только читается.
// Запускается вручную, тратит нейроны.
//
// --mode prompt — один вызов с ответом в JSON, без инструментов;
// --mode site   — сценарий ответа сайта: инструмент search_documents, текст, повтор при сбое.
// --fake 1      — подставная модель вместо настоящей: проверка самого скрипта без нейронов.
//
// Запуск: node scripts/eval-document-models.js --out <файл.json> [--mode site] [--runs 2] [--limit 1100]
//   [--models llama-4-scout,gemma-4-26b] [--only cr90-min-crew,aldhani]

import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { argument, root, sleep } from './eval-server.js';

const limit = Number(argument('--limit', '1100'));
const port = Number(argument('--port', '8796'));
const runs = Number(argument('--runs', '2'));
const mode = argument('--mode', 'prompt');
const isFake = argument('--fake', '') !== '';
const out = argument('--out', '');
if (!out) throw new Error('--out is required');
const MODELS = argument('--models', 'llama-4-scout,gpt-oss-20b,gemma-4-26b').split(',');
const selected = argument('--only', '').split(',').filter(Boolean);
const read = (...path) => readFileSync(join(root, 'src', ...path), 'utf8');
const cases = JSON.parse(read('evals', 'document-models.json')).filter(
  ({ id }) => selected.length === 0 || selected.includes(id),
);
const source = join(root, 'src').replaceAll('\\', '/');
const features = `${source}/workers/simplegram/features`;

const WORKER = `
import { searchDocuments } from '${features}/documents/application/search-documents.js';
import { createSearchStore } from '${features}/documents/adapters/search-store.js';
import { embedTexts } from '${features}/documents/adapters/embedding-model.js';
import { rerankTexts } from '${features}/documents/adapters/reranker-model.js';
import { LLAMA_4_SCOUT } from '${features}/web-chat/adapters/models/llama-4-scout/llama-4-scout.js';
import { findModel } from '${features}/web-chat/adapters/models/all-models/model-list.js';
import { toolPromptsOf } from '${features}/web-chat/adapters/tool-prompts.js';
import { MODEL_CONFIG } from '${features}/web-chat/adapters/model-config.js';
import { replyInConversation } from '${features}/web-chat/application/reply-in-conversation.js';
import { MEMORY_POLICY } from '${features}/web-chat/domain/memory-policy.js';
import { buildReplyMessages } from '${features}/web-chat/domain/conversation-context.js';
import { documentsContent, searchText, selectDocuments } from '${features}/web-chat/domain/document-recall.js';
import { estimateTokens } from '${source}/platform/tokenizer/estimate.js';
import { getLlama4Tokenizer } from '${source}/platform/tokenizer/llama4.js';

const LIMIT = 1000;
const count = (text) => { try { return getLlama4Tokenizer({}).count(text); } catch { return estimateTokens(text); } };

const windowOf = ({ text, reply }) => (text ? [{ text, reply }] : []);
const searchBase = (env, query) => {
  const store = createSearchStore({ db: env.DOCUMENTS, vectors: env.DOCUMENT_VECTORS });
  return searchDocuments(query, {
    store,
    embed: async (query) => (await embedTexts(env.AI, [query])).vectors[0],
    rerank: (query, chunks, texts) => rerankTexts(env.AI, query, texts),
  });
};

async function find(env, item) {
  const result = await searchBase(env, searchText(item.next, windowOf(item)));
  return { chunks: selectDocuments(result.chunks, LIMIT, count).chunks, failures: result.failures };
}

const fakeRun = (input) => input.tools
  ? { response: '', tool_calls: [{ name: 'search_documents', arguments: { query: 'test ship' } }], usage: { prompt_tokens: 1000, completion_tokens: 10 } }
  : { response: { reply: 'Fake reply.' }, usage: { prompt_tokens: 1000, completion_tokens: 10 } };

const tokensOf = (usage) => ({ input: usage.prompt_tokens, output: usage.completion_tokens });

// Ответ тем же сценарием, что на сайте. Первый поиск — сохранённый, поиск инструментом — настоящий.
async function answerAsSite(env, item, chunks, modelId, isFake) {
  const model = isFake ? LLAMA_4_SCOUT : findModel(modelId);
  const startedAt = Date.now();
  const queries = [];
  const outputs = [];
  const usage = { prompt_tokens: 0, completion_tokens: 0 };
  const askModel = async (request) => {
    const input = model.buildInput(request, model.replyCall);
    const result = model.readResult(isFake ? fakeRun(input) : await env.AI.run(model.address, input));
    usage.prompt_tokens += result.usage.prompt_tokens;
    usage.completion_tokens += result.usage.completion_tokens;
    outputs.push({ hasTools: Boolean(input.tools), output: result.output, toolCalls: result.toolCalls });
    return { ok: true, ...result };
  };
  const neurons = () => (usage.prompt_tokens * model.neurons.input + usage.completion_tokens * model.neurons.output) / 1e6;
  try {
    const { reply, agent } = await replyInConversation(
      { summary: '', window: windowOf(item), facts: [], documents: { isAvailable: true, chunks } }, item.next,
      { askModel, tokenizer: { count, exact: true }, prompts: { system: model.systemPrompt }, attempts: MODEL_CONFIG.attempts,
        policy: { ...MEMORY_POLICY, replyMaxTokens: model.replyCall.maxTokens }, ...toolPromptsOf(model),
        searchDocuments: async (query) => { queries.push(query); return isFake ? { status: 'ok', chunks: [] } : searchBase(env, query); } });
    return { output: { reply }, calls: outputs.length, queries, stopReason: agent.stopReason, tokens: tokensOf(usage), neurons: neurons(), ms: Date.now() - startedAt };
  } catch (error) {
    // Ответа нет и на сайте: посетитель увидел бы ошибку. Квота — не ответ модели.
    if (error.name !== 'ModelBadOutputError') throw error;
    return { output: null, outputs, calls: outputs.length, queries, tokens: tokensOf(usage), neurons: neurons(), ms: Date.now() - startedAt };
  }
}

async function ask(env, { text, reply, next }, chunks, modelId) {
  const model = findModel(modelId);
  const messages = buildReplyMessages({
    systemPrompt: model.systemPrompt, pinned: '', summary: '', window: text ? [{ text, reply }] : [],
    documents: chunks.length > 0 ? documentsContent(chunks) : '', question: next,
  });
  const startedAt = Date.now();
  const { output, usage } = model.readResult(
    await env.AI.run(model.address, model.buildInput({ kind: 'reply', messages }, model.replyCall)));
  const { input, output: price } = model.neurons;
  return { output, ms: Date.now() - startedAt, tokens: tokensOf(usage),
    neurons: (usage.prompt_tokens * input + usage.completion_tokens * price) / 1e6 };
}

export default { async fetch(request, env) {
  if (request.method !== 'POST') return new Response('ok');
  try {
    const { action, item, chunks, model, mode, isFake } = await request.json();
    if (mode === 'site') return Response.json(await answerAsSite(env, item, chunks, model, isFake));
    return Response.json(action === 'find' ? await find(env, item) : await ask(env, item, chunks, model));
  } catch (error) { return Response.json({ error: String(error?.stack ?? error) }); }
} };`;

const CONFIG = `name = "document-models-eval"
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

const SEARCH_NEURONS = 3;
const saved = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : { found: {}, answers: [] };
const save = () => writeFileSync(out, JSON.stringify(saved, null, 1));

const NOT_FOUND = /not|n't|no (information|data|mention)|нет|не наш/i;
function readReply(output) {
  try {
    return (typeof output === 'string' ? JSON.parse(output) : output)?.reply ?? null;
  } catch {
    return null;
  }
}

async function findOnce(base, item) {
  if (saved.found[item.id]) return;
  const found = await call(base, { action: 'find', item });
  spent += SEARCH_NEURONS;
  if (found.failures.length > 0) throw new Error(`${item.id}: ${JSON.stringify(found.failures)}`);
  const hasFact = found.chunks.some(({ text }) => new RegExp(item.fact).test(text));
  saved.found[item.id] = { chunks: found.chunks, hasFact };
  save();
  console.log(`${item.id}: chunks ${found.chunks.length}, fact ${hasFact}`);
}

async function askOnce(base, item, model, run) {
  if (saved.answers.some((a) => a.id === item.id && a.model === model && a.run === run)) return;
  const { chunks } = saved.found[item.id];
  const { output, ms, neurons, ...details } = await call(base, {
    action: 'ask',
    ...{ item, chunks, model, mode, isFake },
  });
  spent += neurons + (details.queries?.length ?? 0) * SEARCH_NEURONS;
  const reply = readReply(output);
  const isRight = (item.absent ? NOT_FOUND : new RegExp(item.answer)).test(reply ?? '');
  const row = {
    id: item.id,
    model,
    run,
    isRight,
    ms,
    neurons: Math.round(neurons),
    ...details,
    reply,
  };
  // Ответ не по схеме нужен целиком: иначе причина неизвестна.
  if (reply === null) row.raw = output;
  if (item.legends) row.hasLegends = /legends/i.test(reply ?? '');
  saved.answers.push(row);
  save();
  console.log(JSON.stringify(row));
}

// Модели отвечают по одной: одновременные запросы идут через один процесс и искажают время друг друга.
// Первой каждый раз начинает следующая. При сбое одной ответы других всё равно сохраняются.
async function askInTurn(base, item, run, turn) {
  const failures = [];
  for (let index = 0; index < MODELS.length; index += 1) {
    const model = MODELS[(turn + index) % MODELS.length];
    await askOnce(base, item, model, run).catch((error) => failures.push(error));
  }
  if (failures.length > 0) throw failures[0];
}

const dir = mkdtempSync(join(tmpdir(), 'simplegram-models-'));
const { server, base } = await startWorker(dir);
try {
  for (const item of cases) await findOnce(base, item);
  for (let run = 1; run <= runs; run += 1) {
    for (const [index, item] of cases.entries()) await askInTurn(base, item, run, index + run);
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
