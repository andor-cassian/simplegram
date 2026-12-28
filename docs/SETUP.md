# Установка и запуск

## Что нужно

- Node.js 22 или новее (проверено на 24).
- Git.
- Для выпуска вручную: аккаунт Cloudflare и личный вход `npx wrangler login`. Токены в файлы не записываются (SEC-01).

## Первый запуск

```bash
npm ci                          # зависимости строго по package-lock.json
npx playwright install chromium # браузер для приёмочных тестов, около 150 МБ
npm run dev:offline             # чат на http://localhost:8787, без модели и нейронов
npm run dev                     # то же с настоящей моделью
```

Вход на своём компьютере — через подставной Google: страница «Local sign-in» предлагает двух пользователей, `Local Admin` (админ) и `Ann Example` (обычный). Настоящие ключи Google на компьютере не нужны (SEC-01).

Workers AI не работает локально без аккаунта. После `npx wrangler login` `npm run dev` вызывает настоящую модель и тратит квоту аккаунта (около 33 нейронов на короткое сообщение). Без входа чат отвечает «The AI assistant is unavailable right now». Vectorize на своём компьютере не работает: документ загружается и нарезается, но получает `Failed`. Тесты к аккаунту не обращаются: в Vitest модель подменяется заглушкой (`remoteBindings: false`), Playwright запускает `scripts/local-server.js` без модели и подменяет ответы сервера.

npm 11 спрашивает разрешение на установочные скрипты. Для `esbuild` и `workerd` (движок Cloudflare, на котором wrangler запускает воркер) разрешение уже записано в `package.json`, раздел `allowScripts`.

## Проверки перед коммитом

```bash
npm run check            # быстро: линтеры, архитектура, модульные тесты в среде Workers
npm run test:acceptance  # медленнее: сам запускает wrangler dev и браузерные тесты
```

## Выпуск

Выпуск выполняется из GitHub Actions после слияния pull request в `main` (ADR-0003). Нужны секреты репозитория `CLOUDFLARE_API_TOKEN` и `CLOUDFLARE_ACCOUNT_ID`, а также четыре секрета входа (ниже).

После выпуска задача `chat-check` задаёт чату один вопрос (~33 нейрона). Жёлтое предупреждение в ней значит, что модель недоступна и чат не проверен, чаще всего из-за суточного лимита. Когда лимит обновится (00:00 UTC): Actions → Deploy → `chat-check` → Re-run job. Нового выпуска при этом не будет.

Токен для выпуска (TM-004):

1. Cloudflare → API tokens → Create token → Start from scratch → Account policy. Выбрать свой аккаунт, а не All accounts, и три права: **Workers Scripts: Edit**, **D1: Edit**, **Vectorize: Edit** (последние два — для документов, ADR-0019). Шаблон «Edit Cloudflare Workers» не использовать: он даёт лишние права. Global API Key не использовать: он открывает весь аккаунт.
2. Задать срок действия, например 1 год, и напоминание о замене. После окончания срока выпуск перестанет работать, сайт продолжит.
3. GitHub → Settings → Secrets and variables → Actions: вставить токен в `CLOUDFLARE_API_TOKEN`.
4. Actions → Deploy → Run workflow на `main`. Когда выпуск прошёл, удалить прежний токен в Cloudflare.

База документов (ADR-0019) создаётся один раз, до первого выпуска с ней. Команды выполняются в папке проекта после `npx wrangler login`:

```bash
npx wrangler d1 create stellargram-documents
npx wrangler vectorize create stellargram-documents --dimensions=1024 --metric=cosine
```

`database_id` из ответа первой команды записан в `wrangler.toml`. Таблицы создаёт выпуск: шаг `Apply D1 migrations`. Без индекса Vectorize выпуск останавливается с ошибкой, сайт остаётся на прежней версии.

## Вход через Google

Делается один раз, до выпуска. Без этих секретов выпуск останавливается (FM-095).

1. https://console.cloud.google.com → сверху выбрать проект → New project, имя `stellargram` → Create, затем выбрать его.
2. Меню → Google Auth Platform → Get started: App name `Imperial-Comnet/HOLONET-01`, своя почта поддержки, Audience — **External**, своя почта для связи → Create.
3. Audience → Test users → **Add users**: почта админа и тех, кому нужен вход. Пока приложение в режиме Testing, рассчитывать на вход могут только они, до 100 человек. Чтобы вошёл любой: Branding → App domain — home page `https://stellargram.beta-centauri.workers.dev`, privacy policy `https://stellargram.beta-centauri.workers.dev/privacy` → Save, затем Audience → **Publish app**. Какие ещё поля потребует Google, не проверено.
4. Clients → Create client → Application type **Web application**. В Authorized redirect URIs добавить ровно `https://stellargram.beta-centauri.workers.dev/auth/google/callback`. Authorized JavaScript origins оставить пустым → Create.
5. Скопировать Client ID и Client secret сразу: секрет потом не показывается.
6. GitHub → репозиторий → Settings → Secrets and variables → Actions → New repository secret, четыре раза:

| Имя | Значение |
| --- | --- |
| `GOOGLE_CLIENT_ID` | Client ID из шага 5 |
| `GOOGLE_CLIENT_SECRET` | Client secret из шага 5 |
| `ADMIN_EMAILS` | почта админа; несколько — через запятую |
| `CHECK_TOKEN` | случайная строка не короче 32 символов из менеджера паролей |

Сменить админа: изменить `ADMIN_EMAILS` и запустить Actions → Deploy → Run workflow. Права меняются сразу, входить заново не нужно.

Если Google показывает `redirect_uri_mismatch`, адрес в шаге 4 отличается хотя бы одним символом.
