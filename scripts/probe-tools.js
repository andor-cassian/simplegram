#!/usr/bin/env node
// Проба: как модель вызывает поиск по документам (docs/specs/agent-steps.md, FR-228, AC-251).
// Способ A — поле tools, результат ролью tool с идентификатором вызова. Способ B — схема как у
// AgentStep, результат ролью tool. Запускается вручную, в npm run check не входит: тратит нейроны
// Workers AI. Останавливается, когда израсходован предел (NFR-69).
//
// Поиск не настоящий: на вызов возвращается готовый отрывок документа. Проверяется только, просит ли
// модель поиск и верно ли отвечает по отрывку.
//
// Запуск: node scripts/probe-tools.js [--limit 600] [--port 8799] [--out файл.json]

import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { argument, neuronsOf, root, sleep } from './eval-server.js';

const limit = Number(argument('--limit', '600'));
const port = Number(argument('--port', '8799'));
const out = argument('--out', join(tmpdir(), 'simplegram-probe-tools.json'));
const MODEL = '@cf/meta/llama-4-scout-17b-16e-instruct';
const TOOL = 'search_documents';
const JSON_RULE = /\n+Respond only with a JSON object[\s\S]*$/;

const { questions, history } = JSON.parse(
  readFileSync(join(root, 'src', 'evals', 'tools-probe.json'), 'utf8'),
);
const system = readFileSync(
  join(root, 'src', 'prompts', 'web-chat', 'llama-4-scout', 'system.md'),
  'utf8',
).trim();

const DESCRIPTION =
  'Search the library of documents about the series Andor and Star Wars ships. Call it for every question about characters, events, places, organizations or ships from Star Wars, even if you think you know the answer. Do not call it for greetings, translation, or messages about the visitor. The query is a few keywords in English.';
const PARAMETERS = {
  type: 'object',
  properties: { query: { type: 'string', description: 'A few keywords' } },
  required: ['query'],
};
const STEP_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['action'],
  properties: {
    action: { type: 'string', enum: ['reply', TOOL] },
    reply: { type: 'string', minLength: 1, maxLength: 4000 },
    query: { type: 'string', minLength: 1, maxLength: 200 },
  },
};

const pairs = (toReply) =>
  history.flatMap(({ text, reply }) => [
    { role: 'user', content: text },
    { role: 'assistant', content: toReply(reply) },
  ]);

const VARIANTS = {
  A: {
    messages: (question) => [
      { role: 'system', content: system.replace(JSON_RULE, '') },
      ...pairs((reply) => reply),
      { role: 'user', content: question },
    ],
    options: {
      tools: [
        {
          type: 'function',
          function: { name: TOOL, description: DESCRIPTION, parameters: PARAMETERS },
        },
      ],
    },
  },
  B: {
    messages: (question) => [
      {
        role: 'system',
        content: `${system.replace(JSON_RULE, '')}\n\n${DESCRIPTION}\n\nWhile the tool ${TOOL} is available, respond only with {"action": "reply", "reply": "<your answer>"} or {"action": "${TOOL}", "query": "<a few keywords>"}.`,
      },
      ...pairs((reply) => JSON.stringify({ action: 'reply', reply })),
      { role: 'user', content: question },
    ],
    options: { response_format: { type: 'json_schema', json_schema: STEP_SCHEMA } },
  },
};

const parsed = (value) => {
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    // Обычный текст: у способа A ответ не обязан быть JSON.
    return value;
  }
};

const searchStep = (args, field, callId = 'call_1') => ({
  callId,
  query: parsed(args)?.query ?? '',
  field,
});

// { query, callId } — модель просит поиск; { reply } — отвечает сама.
function readStep(result) {
  const call = result.tool_calls?.[0];
  if (call) return searchStep(call.arguments ?? call.function?.arguments, 'tool_calls', call.id);
  return readText(result.response);
}

function readText(response) {
  const output = parsed(response);
  if (output?.action === TOOL) return searchStep(output, 'schema');
  if (output?.name === TOOL) return searchStep(output.parameters ?? output.arguments, 'text');
  return { reply: output?.reply ?? String(response ?? '') };
}

const WORKER = `export default { async fetch(request, env) {
  if (request.method !== 'POST') return new Response('ok');
  try { return Response.json({ result: await env.AI.run('${MODEL}', await request.json()) }); }
  catch (error) { return Response.json({ error: String(error?.message ?? error) }); }
} };`;

async function startWorker(dir) {
  writeFileSync(join(dir, 'index.js'), WORKER);
  writeFileSync(
    join(dir, 'wrangler.toml'),
    'name = "tools-probe"\nmain = "index.js"\ncompatibility_date = "2026-12-01"\n[ai]\nbinding = "AI"\n',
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

const spent = { neurons: 0, calls: 0 };

async function ask(base, input) {
  if (spent.neurons >= limit) throw new Error(`Limit of ${limit} neurons is reached`);
  const response = await fetch(base, {
    method: 'POST',
    body: JSON.stringify({ max_tokens: 200, temperature: 0.3, ...input }),
  });
  const { result, error } = await response.json();
  if (error) throw new Error(error);
  spent.calls += 1;
  spent.neurons += neuronsOf(
    result.usage?.prompt_tokens ?? 0,
    result.usage?.completion_tokens ?? 0,
  );
  return result;
}

async function probe(base, variant, question) {
  const { messages, options } = VARIANTS[variant];
  const start = messages(question.text);
  const step = readStep(await ask(base, { messages: start, ...options }));
  const row = {
    variant,
    id: question.id,
    needsSearch: Boolean(question.document),
    ...step,
  };
  if (step.query === undefined || !question.document) {
    return { ...row, searched: step.query !== undefined };
  }
  const second = await ask(base, {
    messages: [
      ...start,
      {
        role: 'assistant',
        content: '',
        tool_calls: [
          {
            id: step.callId,
            type: 'function',
            function: { name: TOOL, arguments: JSON.stringify({ query: step.query }) },
          },
        ],
      },
      { role: 'tool', tool_call_id: step.callId, content: question.document },
    ],
    ...options,
  });
  const final = readStep(second);
  const correct = new RegExp(question.expect, 'i').test(final.reply ?? '');
  return { ...row, searched: true, reply: final.reply, again: final.query, correct };
}

const dir = mkdtempSync(join(tmpdir(), 'simplegram-probe-'));
const { server, base } = await startWorker(dir);
const rows = [];
try {
  for (const variant of ['A', 'B']) {
    for (const question of questions) {
      const row = await probe(base, variant, question);
      rows.push(row);
      console.log(JSON.stringify(row));
    }
  }
} catch (error) {
  console.error(`Stopped: ${error.message}`);
  process.exitCode = 1;
} finally {
  server.kill();
  await sleep(1000);
  rmSync(dir, { recursive: true, force: true });
  writeFileSync(out, JSON.stringify({ spent, rows }, null, 2));
  console.log(`${spent.calls} calls, ${Math.round(spent.neurons)} neurons, ${out}`);
}
