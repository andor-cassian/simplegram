# Архитектура simplegram

Состояние на 2026-12-27: чат с памятью и выбором модели ответа, закреплёнными фактами, агентным циклом с инструментом `search_history` и сжатием памяти в фоне; вход через Google; админка параметров и промптов, чатов пользователей и статистики вызовов модели. Решения: `docs/adr/`, спецификации: `docs/specs/`. Модель, промпты, лимиты и сборка контекста: `docs/AI.md`.

Три уровня C4 идут от общего к частному: кто пользуется системой, из каких частей она состоит, что внутри двух главных частей. Диаграммы нарисованы обычным `flowchart` Mermaid с обозначениями C4: встроенные `C4Context` и `C4Container` кладут подписи поверх блоков и не управляют раскладкой.

Цвета: тёмно-синий — человек, синий — часть simplegram, серый — внешняя система, цилиндр — хранилище, пунктир — работа в фоне после ответа.

## C4. Уровень 1: контекст

Кто пользуется системой и с какими внешними системами она связана.

```mermaid
flowchart TB
  visitor(["<b>Посетитель</b><br/>[Человек]<br/>пишет сообщения в чат"]):::person
  engineer(["<b>Инженер</b><br/>[Человек]<br/>меняет настройки, мержит изменения"]):::person
  sg["<b>simplegram</b><br/>[Система]<br/>веб-чат с ИИ на Cloudflare Workers"]:::system
  ai["<b>Workers AI</b><br/>[Внешняя система]<br/>Llama 4 Scout, gpt-oss-20b, Gemma 4 26B,<br/>10 000 нейронов в сутки бесплатно"]:::ext
  google["<b>Google</b><br/>[Внешняя система]<br/>вход, OpenID Connect"]:::ext
  gh["<b>GitHub</b><br/>[Внешняя система]<br/>репозиторий, pull request, GitHub Actions"]:::ext

  visitor -- "вход, сообщения, ответы<br/>[HTTPS]" --> sg
  sg -- "код входа → имя и почта<br/>[HTTPS]" --> google
  engineer -- "параметры и промпты на /admin,<br/>вход как админ<br/>[HTTPS]" --> sg
  engineer -- "мержит pull request" --> gh
  sg -- "промпт → ответ, сводка<br/>или факты в JSON<br/>[привязка AI]" --> ai
  gh -- "новая версия воркера<br/>[Wrangler, API-токен]" --> sg

  classDef person fill:#08427b,color:#fff,stroke:#052e56
  classDef system fill:#1168bd,color:#fff,stroke:#0b4884
  classDef ext fill:#6b6b6b,color:#fff,stroke:#4d4d4d
```

## C4. Уровень 2: контейнеры

Из каких частей состоит система.

```mermaid
flowchart TB
  visitor(["<b>Посетитель</b>"]):::person
  engineer(["<b>Инженер</b>"]):::person

  subgraph sg["simplegram"]
    browser[("<b>Хранилище браузера</b><br/>[localStorage]<br/>тема и буквы")]:::box
    page["<b>Страница чата</b><br/>[HTML, CSS, JavaScript]<br/>вкладки до трёх чатов, лента,<br/>отправка по очереди в каждом чате"]:::box
    admin["<b>Страница админки</b><br/>[HTML, CSS, JavaScript]<br/>параметры, четыре промпта,<br/>точность токенов, журнал изменений;<br/>чаты пользователей, статистика,<br/>документы"]:::box
    worker["<b>Воркер</b><br/>[Cloudflare Worker, Hono, Zod]<br/>проверяет ввод и частоту, читает настройки,<br/>даёт разговору функцию «спросить модель»"]:::box
    conversation[("<b>Разговор</b><br/>[Durable Object Conversation, SQLite]<br/>один на разговор: пары, окно, сводка, факты,<br/>поиск FTS5, агентный цикл, сжатие памяти")]:::box
    accounts[("<b>Учётные записи</b><br/>[Durable Object Accounts, SQLite]<br/>один на чат: пользователи, сессии,<br/>владельцы разговоров, счётчик за день")]:::box
    settings[("<b>Настройки</b><br/>[Durable Object Settings, SQLite]<br/>один на чат: параметры, промпты,<br/>20 изменений, 100 образцов точности")]:::box
    statistics[("<b>Статистика</b><br/>[Durable Object Statistics, SQLite]<br/>один на чат: вызовы модели<br/>без текстов, 30 дней")]:::box
    processor["<b>Обработка документа</b><br/>[Durable Object DocumentProcessor]<br/>один на версию документа:<br/>чанки, эмбеддинги, повторы"]:::box
    documents[("<b>Документы</b><br/>[D1 и Vectorize]<br/>тексты, чанки, индекс FTS5;<br/>векторы чанков")]:::box
    limiter[("<b>Счётчики частоты</b><br/>[Workers Rate Limiting]<br/>сообщения — по пользователю;<br/>вход и настройки — по IP")]:::box
  end

  ai["<b>Workers AI</b><br/>[Внешняя система]<br/>Llama 4 Scout, gpt-oss-20b, Gemma 4 26B,<br/>bge-m3, bge-reranker-base"]:::ext
  google["<b>Google</b><br/>[Внешняя система]<br/>вход"]:::ext

  visitor --> page
  engineer --> admin
  page -- "тема, буквы" --> browser
  page -- "вход, сообщение, история,<br/>публичные настройки [HTTPS]" --> worker
  worker -- "сессия, владелец,<br/>дневной лимит [RPC]" --> accounts
  worker -- "обмен кода входа [HTTPS]" --> google
  admin -- "чтение и сохранение<br/>настроек [HTTPS]" --> worker
  worker -- "сообщение + настройки;<br/>извлечение фактов [RPC]" --> conversation
  worker -- "настройки, образец<br/>точности [RPC]" --> settings
  worker -- "учёт вызовов, отчёт [RPC]" --> statistics
  conversation -. "учёт сжатия [RPC]" .-> statistics
  worker -- "загрузка, список,<br/>удаление" --> documents
  worker -- "начать обработку [RPC]" --> processor
  processor -- "чанки, векторы,<br/>состояние" --> documents
  processor -- "эмбеддинги [AI]" --> ai
  processor -. "учёт [RPC]" .-> statistics
  worker -- "проверка частоты" --> limiter
  conversation -- "ответ и факты — функцией воркера;<br/>сводка в фоне — своей привязкой [AI]" --> ai
  conversation -. "настройки<br/>для сжатия [RPC]" .-> settings

  classDef person fill:#08427b,color:#fff,stroke:#052e56
  classDef box fill:#2a6fb5,color:#fff,stroke:#1b4f86
  classDef ext fill:#6b6b6b,color:#fff,stroke:#4d4d4d
```

Скрипты и стили отдаёт Cloudflare Static Assets. Воркер получает `/`, `/admin`, `/admin/chats`, `/admin/statistics`, `/admin/documents`, `/auth/*` и `/api/*`: какую страницу показать, зависит от сессии (ADR-0016). Журнал событий (Cloudflare Logs, без текстов) пишут воркер и оба объекта; он показан на DFD ниже.

## C4. Уровень 3: компоненты

Подробно показаны два контейнера, где находится логика чата: воркер и разговор. Блок — один или несколько файлов; пути — от `src/workers/simplegram/features/`, на схеме разговора — от `features/web-chat/`. Общий код (`src/platform/`: журнал, ошибки, токенизатор) и схемы `src/contracts/` нужны почти всем блокам, поэтому их связи не нарисованы.

### Воркер

```mermaid
flowchart TB
  page["<b>Страница чата</b>"]:::box
  admin["<b>Страница админки</b>"]:::box

  subgraph worker["Воркер simplegram"]
    entry["<b>Маршруты и middleware</b><br/>index.js, platform/http.js, platform/rate-limit.js<br/>X-Request-Id, журнал запроса, частота, ошибки"]:::comp
    access["<b>Вход и права</b><br/>accounts/api/: access.js, login.js, pages.js,<br/>account.js, message-quota.js<br/>сессия, роль, владелец, дневной лимит"]:::comp
    oidc["<b>Адаптеры входа</b><br/>accounts/adapters/: google-oidc.js,<br/>secrets.js, accounts-store.js"]:::comp
    convapi["<b>История и удаление</b><br/>web-chat/api/conversations.js"]:::comp
    send["<b>Обработчик сообщения</b><br/>web-chat/api/send-message.js<br/>проверка ввода, лимит в токенах, ответ"]:::comp
    userchats["<b>Чаты пользователей</b><br/>user-chats/api/user-chats.js<br/>user-chats/application/delete-user.js<br/>поиск, чтение, удаление"]:::comp
    stats["<b>Статистика</b><br/>statistics/api/statistics.js<br/>statistics/adapters/call-recorder.js<br/>отчёт и учёт вызовов"]:::comp
    docs["<b>Документы</b><br/>documents/api/documents.js<br/>documents/adapters/documents-store.js,<br/>vector-index.js, document-search.js<br/>загрузка, список, удаление, поиск"]:::comp
    adminapi["<b>Обработчики настроек</b><br/>settings/api/admin-settings.js<br/>settings/domain/settings-rules.js<br/>settings/domain/model-settings-rules.js"]:::comp
    model["<b>Адаптер модели</b><br/>web-chat/adapters/workers-ai-model.js<br/>model-config.js, model-call-log.js<br/>models/: файл на каждую модель ответа<br/>функция «спросить модель»"]:::comp
    facts["<b>Запуск извлечения фактов</b><br/>web-chat/api/facts-extraction.js"]:::comp
    accuracy["<b>Точность токенов</b><br/>web-chat/api/token-accuracy-log.js"]:::comp
    convstore["<b>Доступ к разговору</b><br/>web-chat/adapters/conversation-store.js"]:::comp
    setstore["<b>Доступ к настройкам</b><br/>settings/adapters/settings-store.js<br/>значения по умолчанию при сбое"]:::comp
  end

  limiter[("<b>Счётчики частоты</b>")]:::box
  ai["<b>Workers AI</b>"]:::ext
  conversation[("<b>Разговор</b><br/>Durable Object")]:::box
  settings[("<b>Настройки</b><br/>Durable Object")]:::box
  accounts[("<b>Учётные записи</b><br/>Durable Object")]:::box
  statistics[("<b>Статистика</b><br/>Durable Object")]:::box
  processor["<b>Обработка документа</b><br/>Durable Object"]:::box
  documents[("<b>Документы</b><br/>D1 и Vectorize")]:::box
  google["<b>Google</b>"]:::ext

  page --> entry
  admin --> entry
  entry --> limiter
  entry --> access
  access --> oidc
  oidc --> accounts
  oidc --> google
  convapi -- "владелец" --> oidc
  send -- "владелец, лимит" --> access
  entry --> convapi
  entry --> send
  entry --> adminapi
  entry --> userchats
  entry --> stats
  entry --> docs
  docs --> documents
  docs -- "начать обработку" --> processor
  processor --> documents
  processor -- "эмбеддинги" --> ai
  send -. "после ответа" .-> stats
  stats --> statistics
  stats -- "имена" --> oidc
  stats -- "тексты вызовов" --> convstore
  stats -- "срок хранения" --> setstore
  userchats -- "стереть связь" --> statistics
  userchats --> oidc
  userchats --> convstore
  userchats -- "срок хранения" --> setstore
  convapi --> convstore
  convapi -- "срок хранения" --> setstore
  send --> convstore
  send --> model
  send -- "настройки" --> setstore
  send -. "после ответа" .-> facts
  send -. "после ответа" .-> accuracy
  accuracy -.-> setstore
  adminapi --> setstore
  model --> ai
  convstore --> conversation
  setstore --> settings
  facts -. "extractFacts [RPC]" .-> conversation

  classDef box fill:#2a6fb5,color:#fff,stroke:#1b4f86
  classDef comp fill:#cfe3f7,color:#0b2b4a,stroke:#2a6fb5
  classDef ext fill:#6b6b6b,color:#fff,stroke:#4d4d4d
```

### Разговор

Обработчик сообщения вызывает объект по RPC и передаёт настройки, промпты и функцию «спросить модель». Объект сам вызывает модель только при сжатии памяти: у будильника нет запроса посетителя (ADR-0013). Ответ и факты идут в модель через функцию воркера.

```mermaid
flowchart TB
  worker["<b>Воркер</b>"]:::box
  alarm(["<b>Будильник объекта</b><br/>сжатие или конец срока хранения"]):::box

  subgraph conversation["Разговор: Durable Object Conversation"]
    object["<b>Объект разговора</b><br/>adapters/conversation-object.js<br/>очередь сообщений, запись итогов, удаление по сроку"]:::comp
    subgraph scenarios["Сценарии: application/"]
    reply["<b>Ответить в разговоре</b><br/>reply-in-conversation.js<br/>отбор пар в бюджет, нужно ли сжатие"]:::comp
    extract["<b>Извлечь факты</b><br/>extract-facts.js"]:::comp
    compress["<b>Сжать память</b><br/>compress-memory.js"]:::comp
    loop["<b>Агентный цикл</b><br/>agent-loop.js, agent-step.js, search-tools.js<br/>ответ или поиск, лимит шагов и времени"]:::comp
    end
    domain["<b>Правила памяти</b><br/>domain/: conversation-context.js, memory-policy.js,<br/>pinned-facts.js, memory-facts.js, memory-recall.js, document-recall.js, message-text.js<br/>сборка сообщений, бюджеты, отбор фактов и найденного"]:::comp
    prompts["<b>Описания инструментов</b><br/>adapters/tool-prompts.js"]:::comp
    tables[("<b>Таблицы разговора</b><br/>adapters/conversation-tables.js, SQLite<br/>state, pairs, facts, memory_index (FTS5)")]:::comp
    calls["<b>Учёт вызовов модели</b><br/>adapters/model-call-log.js, model-call-texts.js<br/>statistics/adapters/call-recorder.js<br/>тексты — в таблицу model_calls,<br/>числа — в статистику"]:::comp
  end

  ai["<b>Workers AI</b>"]:::ext
  settings[("<b>Настройки</b><br/>Durable Object")]:::box
  statistics[("<b>Статистика</b><br/>Durable Object")]:::box

  worker -- "sendMessage, extractFacts,<br/>getHistory, remove" --> object
  alarm -.-> object
  object --> tables
  object --> prompts
  object --> reply
  object -. "после ответа" .-> extract
  object -. "по будильнику" .-> compress
  reply --> loop
  scenarios --> domain
  loop -- "search_history" --> tables
  loop -. "search_documents [RPC]" .-> worker
  loop -- "ответ" --> ai
  extract -. "факты" .-> ai
  compress -. "сводка" .-> ai
  object -. "настройки для сжатия" .-> settings
  object -. "после ответа и сжатия" .-> calls
  calls -.-> tables
  calls -. "числа сжатия [RPC]" .-> statistics

  classDef box fill:#2a6fb5,color:#fff,stroke:#1b4f86
  classDef comp fill:#cfe3f7,color:#0b2b4a,stroke:#2a6fb5
  classDef ext fill:#6b6b6b,color:#fff,stroke:#4d4d4d
```

## Устройство воркера

```text
src/workers/simplegram/
  wrangler.toml          имя simplegram, assets, привязки AI, MESSAGE_RATE_LIMITER, SETTINGS_RATE_LIMITER, SETTINGS_READ_RATE_LIMITER, CONVERSATIONS и SETTINGS (Durable Objects), промпты как текст
  index.js               Hono: маршруты и middleware (журнал, X-Request-Id, частота, ошибки); экспорт классов Conversation и Settings
  README.md
  public/                интерфейс: index.html (чат), admin.html (админка), admin/chats.html (чаты пользователей), admin/statistics.html (статистика), admin/documents.html (документы), privacy.html (о данных), styles/, scripts/, scripts/admin/, i18n/
  features/web-chat/
    api/                 обработчики сообщения, истории и удаления: проверка ввода, коды ошибок, журнал вызовов модели
    application/         сценарии «ответить в разговоре», «сжать память», «извлечь факты» и агентный цикл: проверка схемой, повтор
    adapters/            Workers AI (модель, параметры, тайм-ауты); Durable Object Conversation и доступ к нему
    domain/              проверка текста по длине из настроек; параметры памяти по умолчанию; выбор шага памяти и сборка промпта
  features/accounts/
    api/                 вход через Google, сессия и права, страницы, текущий пользователь, дневной лимит
    adapters/            OpenID Connect, Web Crypto, Durable Object Accounts
    domain/              роли, лимиты и сроки; проверка полей ID token; поиск пользователей
  features/user-chats/
    api/                 чаты пользователей для админа: поиск, чтение, удаление
    application/         удаление пользователя вместе с чатами
  features/statistics/
    api/                 статистика для админа: дни, день, вызовы, вызов
    adapters/            Durable Object Statistics, учёт вызовов модели
    domain/              нейроны и границы дня; промпт по частям
  features/documents/
    api/                 документы для админа: список, загрузка, чтение, удаление, повтор, параметры разбиения
    application/         один шаг обработки: нарезка, порция эмбеддингов, замена прежней версии; гибридный поиск
    adapters/            D1, Vectorize, модели эмбеддингов и переранжирования, Durable Object DocumentProcessor
    domain/              нарезка на чанки, ключевые слова, проверка файла; слова запроса, объединение списков
  migrations/            таблицы D1: документы, чанки, индекс FTS5
  features/settings/
    api/                 обработчики админки и публичных настроек; событие settings.updated
    adapters/            Durable Object Settings, чтение настроек чатом с запасными значениями, значения по умолчанию
    domain/              границы и согласование значений, журнал изменений
src/platform/            журнал JSON, ошибки RFC 9457, X-Request-Id, ограничение частоты, чтение тела JSON
src/prompts/web-chat/    system.md, summarize.md (фолд), compact.md (компактинг), extract-facts.md (факты) — значения по умолчанию (ADR-0006); search-history.md, search-documents.md и search-final.md — шаги агентного цикла (ADR-0012, ADR-0018)
src/contracts/http/      simplegram.openapi.yaml
src/contracts/llm/       chat-reply, conversation-summary, pinned-facts (.schema.json) — structured output модели
src/contracts/tools/     search-history.tool.json, search-documents.tool.json — описания инструментов агента
```

Запрос `POST /api/v1/messages` проходит:

1. `requestContext` — `X-Request-Id`, журнал запроса.
2. `sameOriginOnly` и `authenticate` — чужой `Origin` 403, нет сессии 401 (ADR-0016). Затем `rateLimit` — 10 запросов за 60 с от пользователя, иначе 429 RATE_LIMITED.
3. Обработчик — размер и тип тела, Zod-схема из контракта, формат `Idempotency-Key`. Без `conversationId` создаётся новый разговор, с ним открывается существующий.
4. Обработчик читает действующие настройки у объекта `Settings` (при сбое — значения по умолчанию и событие `settings.fallback`, FR-41). `withMessageQuota` проверяет у объекта `Accounts` владельца разговора (404) и дневной лимит (429 DAILY_LIMIT_REACHED), после ответа записывает итог.
5. Durable Object разговора по RPC получает сообщение, параметры и промпты из настроек и функцию «спросить модель». Запросы одного разговора идут строго по одному; повтор с тем же `Idempotency-Key` возвращает сохранённый ответ.
6. Сценарий `replyInConversation` — доменное правило (длина из настроек), выбор шага сжатия (ADR-0010) и ответ; сам компактинг или фолд идёт после ответа по будильнику объекта (ADR-0013); каждый ответ модели проверяется схемой, один повтор. Новейшие действующие факты идут блоком `<pinned_facts>` в каждом промпте (ADR-0011). Ответ даёт агентный цикл (с этапа 10, ADR-0012): модель может до `historySearches` раз запросить инструмент `search_history`, объект разговора ищет по словам запроса в долговременной памяти (факты не из блока и пары вне окна, FTS5) и возвращает найденное сообщением `tool`; со спринта 12 есть и второй инструмент, `search_documents`, а перед ответом сервер сам ищет в документах (ADR-0018, ADR-0019); на этапах 6–9 сервер сам искал по словам вопроса и добавлял блок `<recalled>` (ADR-0008). Пара, окно и сводка сохраняются одной транзакцией SQLite, будильник удаления переставляется на срок хранения из настроек.
7. После ответа (`waitUntil`) обработчик сравнивает оценку промпта с фактом Workers AI: при расхождении больше порога — `tokens.accuracy_drift`; при точном подсчёте сохраняет образец в объект `Settings` (ADR-0009). Затем там же (`waitUntil`) воркер вызывает у объекта разговора `extractFacts`: отдельный вызов модели по последней паре и действующим фактам, итог — новые факты и пометки устаревших одной транзакцией; сбой — `facts.extract_failed`, ответ посетителю уже отправлен (ADR-0011, FM-053).
8. Ответ `{ "reply", "conversationId" }`, либо 404 CONVERSATION_NOT_FOUND, 503 MODEL_UNAVAILABLE, 502 MODEL_BAD_OUTPUT.

`GET /api/v1/conversations/{id}/messages` и `DELETE /api/v1/conversations/{id}` проходят `requestContext` без ограничения частоты (TM-011) и обращаются к тому же объекту; история не отдаёт разговор старше срока хранения из настроек.

Вкладки чатов (docs/specs/chat-tabs.md): `GET /api/v1/conversations` берёт у объекта `Accounts` открытые чаты пользователя, а название каждого — у его объекта `Conversation` (начало первого сообщения и имя модели; отдельно не хранится). `POST /api/v1/conversations/{id}/close` записывает в `Accounts` время закрытия: чат пропадает у пользователя, данные остаются до конца срока и видны админу. Предел в три чата проверяет `beginMessage` того же объекта до вызова модели, поэтому одновременные запросы его не обходят. На странице `chat-tabs.js` хранит вкладки, у каждой свои лента и очередь отправки; `chat-tabs-view.js` их рисует.

Чаты пользователей (docs/specs/user-chats.md): только админу, модель не вызывается. Поиск — `POST /api/v1/admin/users/search`: почта не попадает в адрес запроса, который Cloudflare может записать в журнал; пользователь обозначен случайным `id`, а не `sub`. Удаление пользователя идёт так: объект `Accounts` закрывает сессии и отдаёт список чатов, воркер удаляет их по 10 одновременно, стирает связь с пользователем в `Statistics`, затем `Accounts` удаляет запись. Если чат не удалился, запись остаётся, и удаление повторяют.

Статистика (docs/specs/statistics.md, ADR-0017): `withModelCallLog` передаёт каждый вызов модели учёту. После ответа воркер пишет строку без текста в объект `Statistics`, а промпт и ответ — в таблицу `model_calls` разговора; сжатие памяти объект разговора учитывает сам. Сбой учёта — событие `statistics.record_failed`, ответ не меняется. Страница только читает: `GET /api/v1/admin/statistics/*`.

Документы (docs/specs/manage-documents.md, ADR-0019): загрузка записывает текст в D1 и сразу отвечает 202. Дальше работает объект `DocumentProcessor`: по будильнику делает один шаг — нарезает текст, считает эмбеддинги 20 чанков и пишет их в Vectorize или завершает обработку. Состояние — в D1, поэтому после сбоя шаг повторяется, а готовые чанки не пересчитываются. Новая версия документа заменяет прежнюю одним действием, только когда готова целиком. Векторы без строки в D1 безвредны: текст чанка берётся из D1.

Поиск по документам (docs/specs/document-answers.md): функцию поиска воркер передаёт объекту разговора по RPC вместе с сообщением, как и функцию «спросить модель». Объект вызывает её до первого вызова модели и ещё раз, если модель запросила `search_documents`. Поиск ходит в Vectorize и D1 одновременно, оценивает чанки моделью и возвращает подходящие. Расход — в Statistics, вид `search`.

Админка (ADR-0006): `GET /api/v1/admin/settings` отдаёт настройки, границы, значения по умолчанию, параметры только для чтения и журнал. `PUT /api/v1/admin/settings` проходит `rateLimit` с привязкой `SETTINGS_RATE_LIMITER` (10 сохранений за 60 с), проверку тела и правила FR-30…FR-32, затем объект `Settings` в одной транзакции сверяет версию (иначе 409 SETTINGS_CONFLICT), записывает настройки и журнал. `GET /api/v1/admin/token-accuracy` отдаёт коэффициенты точности подсчёта по последним 100 образцам (ADR-0009). `GET /api/v1/settings` отдаёт странице чата длину сообщения и срок хранения. Три чтения настроек проходят общий `rateLimit` с привязкой `SETTINGS_READ_RATE_LIMITER` (60 за 60 с с IP, FR-126). Все адреса `/api/v1/admin/*` — только админу (FR-187).

## DFD с границами доверия

### DFD этапа 2

```mermaid
flowchart LR
  subgraph B1[Граница 1: устройство посетителя]
    V((Посетитель)) --> P[Страница чата]
    P <--> LS[(localStorage: тема)]
  end
  subgraph B2[Граница 2: воркер на Cloudflare]
    W[Воркер simplegram]
    L[(Журналы Workers: без текста, ответа и IP)]
    RL[(Rate Limiting: IP около минуты)]
    W --> L
    W --> RL
  end
  subgraph B3[Граница 3: Workers AI]
    AI[Llama 4 Scout]
  end
  subgraph B4[Граница 4: поставка]
    GH[GitHub Actions] -- API-токен из секретов --> CF[Cloudflare API]
  end
  P -- "HTTPS: текст сообщения" --> W
  W -- "системный промпт + текст" --> AI
  AI -- "JSON reply: недоверенные данные" --> W
  W -- "HTTPS: ответ или ошибка RFC 9457" --> P
  CF -- новая версия --> W
```

Персональные данные на этапе 2: текст сообщения в потоках P → W → AI и IP-адрес в потоке W → RL. Текст и ответ не сохранялись и не журналируются (NFR-04), IP-адрес не журналируется (PRV-001). Ответ модели считается недоверенным: проверяется схемой и выводится только как текст (AI-12, TM-008).

### DFD этапа 3: память чата

```mermaid
flowchart LR
  subgraph B1[Граница 1: устройство посетителя]
    V((Посетитель)) --> P[Страница чата]
    P <--> LS[(localStorage: тема, id разговора)]
  end
  subgraph B2[Граница 2: воркер на Cloudflare]
    W[Воркер simplegram: проверка ввода, частота]
    C[Разговор: Durable Object, по одному на разговор]
    S[(Хранилище разговора: все пары и факты со временем, индекс поиска, сводка, ключи идемпотентности; 7 дней)]
    T[Инструмент search_history: только чтение S этого разговора]
    L[(Журналы Workers: без текста, ответа, сводки, IP и id разговора)]
    RL[(Rate Limiting: IP около минуты)]
    W --> L
    W --> RL
    W -- "id разговора, текст, Idempotency-Key" --> C
    C <--> S
    C -- "query модели: недоверенные данные" --> T
    T -- "найденные пары и факты" --> C
    T --> S
    C --> L
  end
  subgraph B3[Граница 3: Workers AI]
    AI[Llama 4 Scout]
  end
  P -- "HTTPS: текст, id разговора" --> W
  C -- "системный промпт + факты + сводка + пары + вопрос, на шаге цикла — запрос и результаты search_history; промпт фолда или компактинга + пары + факты; промпт извлечения + факты + пара" --> AI
  AI -- "JSON reply, action + query, summary или facts: недоверенные данные" --> C
  W -- "HTTPS: ответ, история или ошибка RFC 9457" --> P
```

### DFD этапа 5: токены

```mermaid
flowchart LR
  subgraph B0[Репозиторий Meta на GitHub]
    MV[(tokenizer.model, SHA-256 закреплён)]
  end
  subgraph B2[Граница 2: воркер на Cloudflare]
    W[Воркер simplegram]
    T[Токенизатор Llama 4: BPE, словарь в памяти экземпляра]
    C[Разговор: Durable Object]
    S[(Пары с числом токенов, сводка с числом токенов)]
    L[(Журналы: promptTokens, inputTokens, tokenizeMs, без текста)]
    W --> T
    C --> T
    C <--> S
    W --> L
  end
  subgraph B1[Граница 1: устройство посетителя]
    P[Страница чата: лимит в символах = токены × 3]
  end
  MV -- "копия в репозитории через pull request" --> T
  P -- "вопрос до 2 000 символов" --> W
```

Изменения этапа 5: новой границы доверия нет — словарь входит в код воркера и попадает в него только через pull request (TM-025). Текст считается внутри воркера, наружу не уходит. Число токенов пары — производная от текста, хранится и удаляется вместе с парой; новых категорий персональных данных нет. Подсчёт на подобранном тексте может превысить лимит процессора (TM-024), запасная оценка может занижать плотный текст (TM-026).

### DFD входа, админки и статистики (ADR-0016, ADR-0017)

Действует сейчас; схемы этапов ниже и выше показывают систему до входа.

```mermaid
flowchart LR
  subgraph B1[Граница 1: устройство пользователя]
    U((Пользователь или админ)) --> P[Страницы входа, чата и админки]
    P <--> CK[(Cookie: сессия; начатый вход на 10 минут)]
  end
  subgraph B2[Граница 2: воркер на Cloudflare]
    W[Воркер stellargram]
    A[(Учётные записи: sub, почта, имя, хеш сессии, владельцы, счётчик)]
    C[(Разговоры: переписка, факты, тексты вызовов модели)]
    ST[(Настройки)]
    SC[(Статистика: вызовы без текстов, sub, 30 дней)]
    DB[(Документы: тексты, чанки, векторы — без личных данных)]
    L[(Журналы: без почты, имени, sub и сессии)]
    W <--> A
    W -- "только владельцу" --> C
    W -- "чтение и удаление — админу" --> C
    W -- "изменение — только админу" --> ST
    W -- "учёт; чтение — только админу" --> SC
    W -- "загрузка и чтение — только админу" --> DB
    C -- "учёт сжатия" --> SC
    W --> L
  end
  subgraph B3[Граница 3: Google]
    G[Вход и ключи подписи]
  end
  subgraph B4[Граница 4: Workers AI]
    AI[Модели ответа, эмбеддингов и переранжирования]
  end
  C -- "промпт" --> AI
  DB -- "тексты чанков" --> AI
  W -- "вопрос для поиска" --> AI
  DB -- "найденные чанки" --> C
  P -- "HTTPS, cookie" --> W
  P -- "выбор аккаунта" --> G
  W -- "код, проверочный код PKCE, секрет клиента" --> G
  G -- "ID token" --> W
```

### DFD этапа 4: админка

```mermaid
flowchart LR
  subgraph B0[Без границы доверия: кто угодно в интернете]
    X((Инженер или посторонний))
  end
  subgraph B1[Граница 1: устройство посетителя]
    V((Посетитель)) --> P[Страница чата]
  end
  subgraph B2[Граница 2: воркер на Cloudflare]
    W[Воркер simplegram]
    ST[Настройки: Durable Object, один на чат]
    SS[(Значения, промпты, версия, журнал 20 изменений, 100 образцов точности токенов: только числа)]
    C[Разговор: Durable Object]
    L[(Журналы Workers: settings.updated без текста промптов и IP)]
    W <--> ST
    ST <--> SS
    W -- "сообщение + действующие настройки" --> C
    W --> L
  end
  subgraph B3[Граница 3: Workers AI]
    AI[Llama 4 Scout]
  end
  X -- "HTTPS без входа: GET и PUT /api/v1/admin/settings, GET /api/v1/admin/token-accuracy" --> W
  P -- "GET /api/v1/settings: лимит длины и срок хранения" --> W
  C -- "промпты и параметры из настроек" --> AI
```

Изменения этапа 4: на схеме API админки открыт, как было до 2026-12-27; теперь он только для админа (ADR-0016, TM-016). Промпты из хранилища настроек попадают в каждый вызов модели (TM-017, TM-018). Новых категорий персональных данных нет: журнал изменений не хранит IP-адрес и сведения о том, кто сохранил.

Дополнено аудитом 2026-12-22: с этапа 7 объект `Settings` хранит 100 последних образцов точности подсчёта токенов (три числа на ответ, без текста), их отдаёт открытый `GET /api/v1/admin/token-accuracy` (TM-041). Три адреса чтения настроек обращаются к тому же объекту, что и каждое сообщение чата; с 2026-12-23 их частота ограничена (TM-040, FR-126).

Изменения этапа 3: тексты пар и сводка хранятся в `S` до 7 дней (PRV-002); идентификатор разговора — единственный ключ доступа к `S` (PRV-003, TM-012); сводка — данные, составленные моделью из сообщений посетителя, и снова попадает в промпт (TM-009). Каждый разговор — отдельный Durable Object, общего изменяемого состояния между разговорами нет (TM-015).

Изменения этапа 6 (ADR-0008): `S` хранит все пары разговора, а не 100 последних, и факты, которые модель выделяет при сводке (PRV-004); найденные пары и факты снова попадают в промпт блоком «Из памяти» — это данные посетителя, помеченные как данные (TM-027); выражение поиска FTS5 строится сервером из слов вопроса и передаётся параметром (TM-029). Новых хранилищ и обработчиков нет.

Изменения этапа 9 (ADR-0011): новый поток в Workers AI — вызов извлечения после каждого ответа, его вход — последняя пара и действующие факты. Факты модель выделяет из каждой пары, а не только при сводке, в том числе особые категории ст. 9 GDPR (PRV-005, AUD-2026-008, решение инженера; DPIA — `docs/PRIVACY.md`). Устаревшие факты помечаются и хранятся до удаления разговора. Факты возвращаются в каждый промпт блоком `<pinned_facts>` — недоверенные данные в теге, закрывающий тег в тексте экранируется (TM-032, FM-060); запись команды как факта — TM-031, проверка промпта на наборе `src/evals/fact-extraction.json`. Новых хранилищ и обработчиков нет.

Изменения 2026-12-25 (ADR-0013): объект разговора сам вызывает Workers AI для сводки через свою привязку `AI`; вход вызова прежний, новых данных и адресов нет. Один будильник объекта запускает сжатие и удаляет разговор по сроку (FM-084).

Изменения этапа 10 (docs/specs/agent-loop.md): автоматическая подгрузка «Из памяти» удалена; модель сама запрашивает поиск инструментом `T` — `search_history`, класс «чтение», не больше `historySearches` раз на сообщение (TM-036, TM-037). Запрос модели — недоверенные данные: из него берутся только буквы и цифры, выражение FTS5 передаётся параметром (TM-029). Инструмент работает внутри объекта разговора и других разговоров не видит. Результаты поиска возвращаются модели в теге `<search_results>` с экранированием (TM-035). У пар и фактов хранится время (PRV-006). Новых хранилищ и обработчиков нет.
