#!/usr/bin/env node
// Ответы по документам на настоящей модели и настоящей базе (docs/specs/document-answers.md, метрика
// успеха). База сайта только читается. Запускается вручную, тратит нейроны: 60–150 на вопрос.
//
// Вопросы — src/evals/document-answers.json: чаты, в каждом сообщения по порядку.
// Запуск: node scripts/eval-answers.js [--chats 0,1] [--port 8796]

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { argument, root, sleep, startEvalServer } from './eval-server.js';

const chats = JSON.parse(readFileSync(join(root, 'src', 'evals', 'document-answers.json'), 'utf8'));
const all = chats.map((_, index) => index).join(',');
const selected = argument('--chats', all).split(',').map(Number);
const server = startEvalServer(Number(argument('--port', '8796')), 'eval-answers', {
  documents: true,
});
const completed = () => server.logs.filter(({ event }) => event === 'request.completed');

async function run(messages) {
  let conversationId;
  for (const { text, answer } of messages) {
    const response = await server.send(text, conversationId);
    ({ conversationId } = response);
    console.log(
      JSON.stringify({
        text,
        isRight: new RegExp(answer, 'i').test(response.reply),
        reply: response.reply,
      }),
    );
  }
}

try {
  await server.ready();
  for (const index of selected) await run(chats[index]);
  // Журнал и учёт приходят чуть позже ответа.
  await sleep(6000);
  for (const event of server.logs.filter(({ event: name }) =>
    ['document.search', 'tool.called', 'tool.failed'].includes(name),
  )) {
    console.log(JSON.stringify(event));
  }
  for (const {
    path,
    agentSteps,
    documentChunks,
    documentsTokens,
    inputTokens,
    promptTokens,
    replyInputTokens,
    modelMs,
    stopReason,
  } of completed().filter((entry) => entry.agentSteps)) {
    console.log(
      JSON.stringify({
        path,
        agentSteps,
        documentChunks,
        documentsTokens,
        inputTokens,
        promptTokens,
        replyInputTokens,
        modelMs,
        stopReason,
      }),
    );
  }
  console.log(JSON.stringify(await server.read('/admin/statistics/days')));
} finally {
  await server.stop();
}
