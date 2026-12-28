#!/usr/bin/env node
// Сайт на своём компьютере с подставным Google (docs/SETUP.md), http://localhost:8787.
//   npm run dev          настоящая модель, тратит нейроны аккаунта
//   npm run dev:offline  без модели: на сообщение приходит «недоступна»; так же его запускают тесты
// Порт: --port 8787.

import { spawn, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localLoginArgs, startFakeGoogle } from './fake-google.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const portIndex = process.argv.indexOf('--port');
const port = portIndex > 0 ? Number(process.argv[portIndex + 1]) : 8787;
const googlePort = port + 1;
const modelArgs = process.argv.includes('--with-model') ? [] : ['--local'];

startFakeGoogle(googlePort);
const wranglerBin = join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const configArgs = ['--config', join(root, 'src', 'workers', 'simplegram', 'wrangler.toml')];

// Таблицы документов в локальной базе. CI=1 — без вопроса о подтверждении.
const migrated = spawnSync(
  process.execPath,
  [wranglerBin, 'd1', 'migrations', 'apply', 'stellargram-documents', '--local', ...configArgs],
  { cwd: root, stdio: ['ignore', 'ignore', 'inherit'], env: { ...process.env, CI: '1' } },
);
if (migrated.status !== 0) process.exit(migrated.status ?? 1);

const wrangler = spawn(
  process.execPath,
  [
    wranglerBin,
    'dev',
    ...configArgs,
    ...modelArgs,
    '--port',
    String(port),
    ...localLoginArgs(googlePort),
  ],
  { cwd: root, stdio: 'inherit' },
);
wrangler.on('exit', (code) => process.exit(code ?? 1));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => wrangler.kill());
