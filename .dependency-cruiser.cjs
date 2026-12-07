// Правила импортов из src/CLAUDE.md (ARCH-03, ARCH-09).
module.exports = {
  forbidden: [
    {
      name: 'domain-is-pure',
      comment:
        'Доменный слой не импортирует адаптеры, HTTP, платформу и библиотеки среды выполнения.',
      severity: 'error',
      from: { path: '/domain/' },
      to: { pathNot: ['/domain/'] },
    },
    {
      name: 'application-no-http',
      comment: 'Прикладной слой не зависит от HTTP-обработчиков и Hono.',
      severity: 'error',
      from: { path: '/application/' },
      to: { path: ['/api/', 'node_modules/hono'] },
    },
    {
      name: 'no-worker-to-worker',
      comment: 'Воркер не импортирует код другого воркера (SEC-14).',
      severity: 'error',
      from: { path: '^src/workers/([^/]+)/' },
      to: { path: '^src/workers/', pathNot: '^src/workers/$1/' },
    },
    {
      name: 'platform-boundaries',
      comment: 'platform/ импортирует только shared/ и contracts/.',
      severity: 'error',
      from: { path: '^src/platform/' },
      to: { path: '^src/(workers|tests)/' },
    },
    {
      name: 'contracts-import-nothing',
      comment: 'contracts/ не импортирует код проекта.',
      severity: 'error',
      from: { path: '^src/contracts/' },
      to: { path: '^src/', pathNot: '^src/contracts/' },
    },
    {
      name: 'no-circular',
      severity: 'error',
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: ['public/', '[.]test[.]js$', '^src/tests/'] },
  },
};
