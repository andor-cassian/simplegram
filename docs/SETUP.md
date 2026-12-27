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

После выпуска задача `chat-check` задаёт чату один вопрос (~50 нейронов). Жёлтое предупреждение в ней значит, что модель недоступна и чат не проверен, чаще всего из-за суточного лимита. Когда лимит обновится (00:00 UTC): Actions → Deploy → `chat-check` → Re-run job. Нового выпуска при этом не будет.

Токен для выпуска (TM-004):

1. Cloudflare → API tokens → Create token → Start from scratch → Account policy. Выбрать свой аккаунт, а не All accounts, и одно право **Workers Scripts: Edit**. Шаблон «Edit Cloudflare Workers» не использовать: он даёт лишние права. Global API Key не использовать: он открывает весь аккаунт.
2. Задать срок действия, например 1 год, и напоминание о замене. После окончания срока выпуск перестанет работать, сайт продолжит.
3. GitHub → Settings → Secrets and variables → Actions: вставить токен в `CLOUDFLARE_API_TOKEN`.
4. Actions → Deploy → Run workflow на `main`. Когда выпуск прошёл, удалить прежний токен в Cloudflare.
