#!/usr/bin/env node
// Сайт на своём компьютере с подставным Google (docs/SETUP.md), http://localhost:8787.
//   npm run dev          настоящая модель, тратит нейроны аккаунта
//   npm run dev:offline  без модели: на сообщение приходит «недоступна»; так же его запускают тесты
// Порт: --port 8787.

import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localLoginArgs, startFakeGoogle } from './fake-google.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const portIndex = process.argv.indexOf('--port');
const port = portIndex > 0 ? Number(process.argv[portIndex + 1]) : 8787;
const googlePort = port + 1;
const modelArgs = process.argv.includes('--with-model') ? [] : ['--local'];

startFakeGoogle(googlePort);
const wrangler = spawn(
  process.execPath,
  [
    join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js'),
    'dev',
    '--config',
    join(root, 'src', 'workers', 'simplegram', 'wrangler.toml'),
    ...modelArgs,
    '--port',
    String(port),
    ...localLoginArgs(googlePort),
  ],
  { cwd: root, stdio: 'inherit' },
);
wrangler.on('exit', (code) => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => wrangler.kill());
