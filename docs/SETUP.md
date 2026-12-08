# Установка и запуск

## Что нужно

- Node.js 22 или новее (проверено на 24).
- Git.
- Для выпуска вручную: аккаунт Cloudflare и личный вход `npx wrangler login`. Токены в файлы не записываются (SEC-01).

## Первый запуск

```bash
npm ci                          # зависимости строго по package-lock.json
npx playwright install chromium # браузер для приёмочных тестов, около 150 МБ
npm run dev                     # чат на http://localhost:8787
```

Workers AI не работает локально без аккаунта. После `npx wrangler login` `npm run dev` вызывает настоящую модель и тратит квоту аккаунта (около 50 нейронов на сообщение). Без входа чат отвечает «The AI assistant is unavailable right now». Тесты к аккаунту не обращаются: в Vitest модель подменяется заглушкой (`remoteBindings: false`), Playwright запускает `wrangler dev --local` и подменяет ответы сервера.

npm 11 спрашивает разрешение на установочные скрипты. Для `esbuild` и `workerd` (движок Cloudflare, на котором wrangler запускает воркер) разрешение уже записано в `package.json`, раздел `allowScripts`.

## Проверки перед коммитом

```bash
npm run check            # быстро: линтеры, архитектура, модульные тесты в среде Workers
npm run test:acceptance  # медленнее: сам запускает wrangler dev и браузерные тесты
```

## Выпуск

Выпуск выполняется из GitHub Actions после слияния pull request в `main` (ADR-0003). Нужны секреты репозитория `CLOUDFLARE_API_TOKEN` и `CLOUDFLARE_ACCOUNT_ID`.
