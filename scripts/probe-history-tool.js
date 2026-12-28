#!/usr/bin/env node
// Проба: вызывает ли модель search_history через поле tools (ADR-0018, п. 5; NFR-79
// docs/specs/document-answers.md). Модели переданы оба инструмента, поиск не выполняется: проверяется
// только, просит ли она нужный. Запускается вручную, тратит нейроны.
//
// Запуск: node scripts/probe-history-tool.js [--limit 300] [--only cat] [--port 8798]
//         --only — только вопросы с этим текстом.

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { argument, neuronsOf, root, sleep } from './eval-server.js';

const limit = Number(argument('--limit', '300'));
const port = Number(argument('--port', '8798'));
const MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
const read = (...path) => readFileSync(join(root, 'src', ...path), 'utf8').trim();

// Промпт и описания — те же, что у сайта.
const prompt = (name) => read('prompts', 'web-chat', 'llama-4-scout', `${name}.md`);
const system = ['system', 'search-history', 'search-documents'].map(prompt).join('\n\n');
const parameters = {
  type: 'object',
  properties: { query: { type: 'string', description: 'A few keywords' } },
  required: ['query'],
};
const tools = ['search-history', 'search-documents'].map((file) => {
  const { name, description } = JSON.parse(read('contracts', 'tools', `${file}.tool.json`));
  return { type: 'function', function: { name, description, parameters } };
});

const context = [
  {
    role: 'user',
    content:
      '<conversation_summary>\nThe visitor plans a trip with friends and has talked about bookings, pets and work.\n</conversation_summary>',
  },
  { role: 'assistant', content: 'Noted.' },
  { role: 'user', content: 'Can you suggest a good breakfast for a long day of walking?' },
  { role: 'assistant', content: 'Oatmeal with nuts and fruit keeps you full for hours.' },
  { role: 'user', content: 'And something quick for the evening?' },
  { role: 'assistant', content: 'Try an omelette with vegetables: it takes ten minutes.' },
];
const QUESTIONS = [
  ['What was my flight number?', 'search_history'],
  ['What is the name of my cat?', 'search_history'],
  ['Which hotel did I say I booked?', 'search_history'],
  ['How did I call my project at work?', 'search_history'],
  ['Remind me what day we agreed to leave.', 'search_history'],
  ['Who is Luthen Rael?', 'search_documents'],
  ['Translate "good morning" into Spanish', null],
  ['My cat is called Pixel', null],
];

const WORKER = `export default { async fetch(request, env) {
  if (request.method !== 'POST') return new Response('ok');
  try { return Response.json({ result: await env.AI.run('${MODEL}', await request.json()) }); }
  catch (error) { return Response.json({ error: String(error?.message ?? error) }); }
} };`;

async function startWorker(dir) {
  writeFileSync(join(dir, 'index.js'), WORKER);
  writeFileSync(
    join(dir, 'wrangler.toml'),
    'name = "history-probe"\nmain = "index.js"\ncompatibility_date = "2026-12-01"\n[ai]\nbinding = "AI"\n',
  );
  const bin = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const server = spawn(process.execPath, [bin, 'dev', '--port', String(port)], {
    cwd: dir,
    env: { ...process.env, WRANGLER_REGISTRY_PATH: join(dir, 'registry') },
    stdio: 'ignore',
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
async function probe(base, [question, expected]) {
  if (spent >= limit) throw new Error(`Limit of ${limit} neurons is reached`);
  const response = await fetch(base, {
    method: 'POST',
    body: JSON.stringify({
      messages: [
        { role: 'system', content: system },
        ...context,
        { role: 'user', content: question },
      ],
      tools,
      max_tokens: 200,
      temperature: 0.3,
    }),
  });
  const { result, error } = await response.json();
  if (error) throw new Error(error);
  spent += neuronsOf(result.usage.prompt_tokens, result.usage.completion_tokens);
  const call = result.tool_calls?.[0];
  const called = call?.name ?? call?.function?.name ?? null;
  console.log(
    JSON.stringify({
      question,
      expected,
      called,
      isRight: called === expected,
      call,
      response: result.response,
    }),
  );
}

const dir = mkdtempSync(join(tmpdir(), 'simplegram-probe-'));
const { server, base } = await startWorker(dir);
try {
  const only = argument('--only', '');
  const selected = QUESTIONS.filter(([question]) => question.includes(only));
  await Promise.all(selected.map((question) => probe(base, question)));
} catch (error) {
  console.error(`Stopped: ${error.message}`);
  process.exitCode = 1;
} finally {
  server.kill();
  await sleep(1000);
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  console.log(`${Math.round(spent)} neurons`);
}
