// Сгенерировано scripts/generate-contracts.js из src/contracts/http/simplegram.openapi.yaml.
// Не изменять вручную: изменить контракт и запустить npm run generate:contracts.

import { z } from 'zod';

export const currentUserSchema = z
  .object({
    name: z
      .union([
        z.string().describe('Имя из аккаунта Google; null, если Google его не передал.'),
        z.null().describe('Имя из аккаунта Google; null, если Google его не передал.'),
      ])
      .describe('Имя из аккаунта Google; null, если Google его не передал.'),
    email: z.string(),
    role: z.enum(['user', 'admin']),
    conversationId: z
      .union([
        z
          .string()
          .regex(new RegExp('^[0-9a-f]{64}$'))
          .describe('Разговор с самым поздним сообщением; null, если разговоров нет.'),
        z.null().describe('Разговор с самым поздним сообщением; null, если разговоров нет.'),
      ])
      .describe('Разговор с самым поздним сообщением; null, если разговоров нет.'),
  })
  .strict();

export const userIdSchema = z
  .string()
  .regex(new RegExp('^[0-9a-f]{32}$'))
  .describe('Идентификатор записи пользователя — 32 шестнадцатеричных символа в нижнем регистре.');

export const searchUsersRequestSchema = z
  .object({
    query: z
      .string()
      .min(1)
      .max(100)
      .describe('Часть имени или почты. Пробелы по краям удаляет страница. Нет поля — весь список.')
      .optional(),
    cursor: z
      .string()
      .regex(new RegExp('^[0-9]{1,16}\\.[0-9a-f]{32}$'))
      .describe('Значение `nextCursor` прошлой страницы.')
      .optional(),
  })
  .strict();

export const userListSchema = z
  .object({
    users: z
      .array(
        z
          .object({
            id: z.string().regex(new RegExp('^[0-9a-f]{32}$')),
            name: z
              .union([
                z.string().describe('Имя из аккаунта Google; null, если Google его не передал.'),
                z.null().describe('Имя из аккаунта Google; null, если Google его не передал.'),
              ])
              .describe('Имя из аккаунта Google; null, если Google его не передал.'),
            email: z.string(),
            lastLoginAt: z.string().datetime({ offset: true }),
            conversationCount: z.number().int().gte(0).describe('Чаты в пределах срока хранения.'),
            isSelf: z.boolean().describe('true у самого админа — удалить себя нельзя (FR-204).'),
          })
          .strict(),
      )
      .max(50),
    nextCursor: z
      .union([
        z.string().describe('null, если пользователей больше нет.'),
        z.null().describe('null, если пользователей больше нет.'),
      ])
      .describe('null, если пользователей больше нет.'),
  })
  .strict();

export const userConversationsSchema = z
  .object({
    conversations: z
      .array(
        z
          .object({
            id: z.string().regex(new RegExp('^[0-9a-f]{64}$')),
            startedAt: z.string().datetime({ offset: true }),
            lastMessageAt: z.string().datetime({ offset: true }),
          })
          .strict(),
      )
      .max(500),
  })
  .strict();

export const documentIdSchema = z.string().regex(new RegExp('^[0-9a-f]{32}$'));

export const chunkingSchema = z
  .object({
    chunkSize: z.number().int().gte(100).lte(800).describe('Токенов в чанке.'),
    overlap: z.number().int().gte(0).lte(200).describe('Токенов из прошлого чанка.'),
  })
  .strict()
  .describe('Перекрытие — не больше половины размера чанка, это проверяет сервер.');

export const documentSchema = z
  .object({
    id: z.string().regex(new RegExp('^[0-9a-f]{32}$')),
    name: z.string(),
    sizeBytes: z.number().int().gte(1),
    uploadedAt: z.string().datetime({ offset: true }),
    status: z.enum(['processing', 'ready', 'failed']),
    chunkCount: z
      .union([
        z.number().int().describe('null, пока текст не нарезан.'),
        z.null().describe('null, пока текст не нарезан.'),
      ])
      .describe('null, пока текст не нарезан.'),
    vectorCount: z.number().int().gte(0).describe('Сколько чанков уже в Vectorize.'),
    processingMs: z
      .union([
        z.number().int().describe('Время обработки без пауз; null, пока не готов.'),
        z.null().describe('Время обработки без пауз; null, пока не готов.'),
      ])
      .describe('Время обработки без пауз; null, пока не готов.'),
    neurons: z
      .union([
        z.number().describe('Расчёт по нашему числу токенов (FR-246); null, пока не готов.'),
        z.null().describe('Расчёт по нашему числу токенов (FR-246); null, пока не готов.'),
      ])
      .describe('Расчёт по нашему числу токенов (FR-246); null, пока не готов.'),
    failure: z
      .union([z.literal('neuronLimit'), z.literal('model'), z.literal('storage'), z.literal(null)])
      .describe(
        'Причина состояния failed: дневной лимит нейронов, модель не ответила, база не ответила.',
      ),
    chunkSize: z.number().int().describe('С какими параметрами нарезана эта версия.'),
    overlap: z.number().int(),
    hasPreviousVersion: z.boolean().describe('Прежняя готовая версия ещё работает.'),
  })
  .strict();

export const documentListSchema = z
  .object({
    documents: z.array(
      z
        .object({
          id: z.string().regex(new RegExp('^[0-9a-f]{32}$')),
          name: z.string(),
          sizeBytes: z.number().int().gte(1),
          uploadedAt: z.string().datetime({ offset: true }),
          status: z.enum(['processing', 'ready', 'failed']),
          chunkCount: z
            .union([
              z.number().int().describe('null, пока текст не нарезан.'),
              z.null().describe('null, пока текст не нарезан.'),
            ])
            .describe('null, пока текст не нарезан.'),
          vectorCount: z.number().int().gte(0).describe('Сколько чанков уже в Vectorize.'),
          processingMs: z
            .union([
              z.number().int().describe('Время обработки без пауз; null, пока не готов.'),
              z.null().describe('Время обработки без пауз; null, пока не готов.'),
            ])
            .describe('Время обработки без пауз; null, пока не готов.'),
          neurons: z
            .union([
              z.number().describe('Расчёт по нашему числу токенов (FR-246); null, пока не готов.'),
              z.null().describe('Расчёт по нашему числу токенов (FR-246); null, пока не готов.'),
            ])
            .describe('Расчёт по нашему числу токенов (FR-246); null, пока не готов.'),
          failure: z
            .union([
              z.literal('neuronLimit'),
              z.literal('model'),
              z.literal('storage'),
              z.literal(null),
            ])
            .describe(
              'Причина состояния failed: дневной лимит нейронов, модель не ответила, база не ответила.',
            ),
          chunkSize: z.number().int().describe('С какими параметрами нарезана эта версия.'),
          overlap: z.number().int(),
          hasPreviousVersion: z.boolean().describe('Прежняя готовая версия ещё работает.'),
        })
        .strict(),
    ),
    chunking: z.object({ chunkSize: z.number().int(), overlap: z.number().int() }).strict(),
  })
  .strict();

export const documentDetailsSchema = z
  .object({
    document: z
      .object({
        id: z.string().regex(new RegExp('^[0-9a-f]{32}$')),
        name: z.string(),
        sizeBytes: z.number().int().gte(1),
        uploadedAt: z.string().datetime({ offset: true }),
        status: z.enum(['processing', 'ready', 'failed']),
        chunkCount: z
          .union([
            z.number().int().describe('null, пока текст не нарезан.'),
            z.null().describe('null, пока текст не нарезан.'),
          ])
          .describe('null, пока текст не нарезан.'),
        vectorCount: z.number().int().gte(0).describe('Сколько чанков уже в Vectorize.'),
        processingMs: z
          .union([
            z.number().int().describe('Время обработки без пауз; null, пока не готов.'),
            z.null().describe('Время обработки без пауз; null, пока не готов.'),
          ])
          .describe('Время обработки без пауз; null, пока не готов.'),
        neurons: z
          .union([
            z.number().describe('Расчёт по нашему числу токенов (FR-246); null, пока не готов.'),
            z.null().describe('Расчёт по нашему числу токенов (FR-246); null, пока не готов.'),
          ])
          .describe('Расчёт по нашему числу токенов (FR-246); null, пока не готов.'),
        failure: z
          .union([
            z.literal('neuronLimit'),
            z.literal('model'),
            z.literal('storage'),
            z.literal(null),
          ])
          .describe(
            'Причина состояния failed: дневной лимит нейронов, модель не ответила, база не ответила.',
          ),
        chunkSize: z.number().int().describe('С какими параметрами нарезана эта версия.'),
        overlap: z.number().int(),
        hasPreviousVersion: z.boolean().describe('Прежняя готовая версия ещё работает.'),
      })
      .strict(),
    text: z.string(),
    chunks: z.array(
      z
        .object({
          position: z.number().int().gte(1),
          section: z.string().describe('Название раздела; пусто у текста без разделов.'),
          text: z.string(),
          tokens: z.number().int().gte(0).describe('По токенизатору Llama 4.'),
          keywords: z.array(z.string()),
        })
        .strict(),
    ),
  })
  .strict();

export const statisticsDayIdSchema = z
  .string()
  .regex(new RegExp('^20[0-9]{2}-[01][0-9]-[0-3][0-9]$'));

export const statisticsCallIdSchema = z.string().regex(new RegExp('^[0-9a-f]{32}$'));

export const statisticsCursorValueSchema = z
  .string()
  .regex(new RegExp('^[0-9]{1,16}\\.[0-9a-f]{32}$'));

export const statisticsDaysSchema = z
  .object({
    days: z
      .array(
        z
          .object({
            day: z.string().regex(new RegExp('^20[0-9]{2}-[01][0-9]-[0-3][0-9]$')),
            messages: z.number().int().gte(0).describe('Сообщения, на которые отвечала модель.'),
            calls: z.number().int().gte(1),
            callsWithoutUsage: z
              .number()
              .int()
              .gte(0)
              .describe('Вызовы без usage: расход неизвестен.'),
            inputTokens: z.number().int().gte(0),
            outputTokens: z.number().int().gte(0),
            neurons: z.number().gte(0),
          })
          .strict(),
      )
      .max(30),
    dailyLimitNeurons: z.number().int().gte(1),
    resetAt: z.string().datetime({ offset: true }).describe('Когда сбросится суточный лимит.'),
  })
  .strict();

export const statisticsDaySchema = z
  .object({
    day: z.string().regex(new RegExp('^20[0-9]{2}-[01][0-9]-[0-3][0-9]$')),
    kinds: z.array(
      z
        .object({
          kind: z.enum(['reply', 'extract', 'fold', 'compact', 'embed', 'search']),
          calls: z.number().int().gte(1),
          neurons: z.number().gte(0),
        })
        .strict(),
    ),
    people: z
      .array(
        z
          .object({
            who: z
              .enum(['user', 'service', 'deleted'])
              .describe('Пользователь, проверка после релиза или удалённый пользователь.'),
            name: z.union([z.string(), z.null()]),
            email: z.union([z.string(), z.null()]),
            userId: z.union([z.string().regex(new RegExp('^[0-9a-f]{32}$')), z.null()]),
            calls: z.number().int().gte(1),
            neurons: z.number().gte(0),
          })
          .strict(),
      )
      .describe('По убыванию расхода.'),
  })
  .strict();

export const statisticsCallsSchema = z
  .object({
    calls: z
      .array(
        z
          .object({
            id: z.string().regex(new RegExp('^[0-9a-f]{32}$')),
            at: z.string().datetime({ offset: true }),
            kind: z.enum(['reply', 'extract', 'fold', 'compact', 'embed', 'search']),
            model: z.string().describe('Название модели.'),
            outcome: z.enum(['ok', 'timeout', 'error', 'binding_missing']),
            inputTokens: z
              .union([
                z.number().int().describe('null, если usage нет.'),
                z.null().describe('null, если usage нет.'),
              ])
              .describe('null, если usage нет.'),
            outputTokens: z.union([z.number().int(), z.null()]),
            neurons: z.union([z.number(), z.null()]),
            durationMs: z.number().int().gte(0),
            who: z
              .enum(['user', 'service', 'deleted'])
              .describe('Пользователь, проверка после релиза или удалённый пользователь.'),
            name: z.union([z.string(), z.null()]),
            email: z.union([z.string(), z.null()]),
          })
          .strict(),
      )
      .max(50),
    nextCursor: z.union([z.string(), z.null()]),
  })
  .strict();

export const statisticsCallSchema = z
  .object({
    kind: z.enum(['reply', 'extract', 'fold', 'compact', 'embed', 'search']),
    parts: z
      .array(
        z
          .object({
            name: z
              .enum([
                'system',
                'tools',
                'pinnedFacts',
                'summary',
                'window',
                'documents',
                'question',
                'search',
                'data',
              ])
              .describe(
                '`tools` — список инструментов, `documents` — найденное до ответа, `data` — данные вызовов сводки и фактов, остальные — части промпта ответа.',
              ),
            tokens: z.number().int().gte(0).describe('По токенизатору Llama 4.'),
            messages: z.array(
              z
                .object({
                  role: z.enum(['system', 'user', 'assistant', 'tool']),
                  content: z.string(),
                })
                .strict(),
            ),
          })
          .strict(),
      )
      .describe('Промпт по частям в порядке отправки. Пустых частей нет.'),
    output: z
      .union([
        z
          .string()
          .describe(
            'Ответ модели как пришёл; null, если модель не ответила. Клиент выводит его только как текст.',
          ),
        z
          .null()
          .describe(
            'Ответ модели как пришёл; null, если модель не ответила. Клиент выводит его только как текст.',
          ),
      ])
      .describe(
        'Ответ модели как пришёл; null, если модель не ответила. Клиент выводит его только как текст.',
      ),
  })
  .strict();

export const conversationIdSchema = z
  .string()
  .regex(new RegExp('^[0-9a-f]{64}$'))
  .describe('Идентификатор разговора — 64 шестнадцатеричных символа в нижнем регистре (FR-16).');

export const idempotencyKeySchema = z
  .string()
  .regex(new RegExp('^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'))
  .describe('UUID в каноническом виде, нижний регистр.');

export const conversationTabsSchema = z
  .object({
    conversations: z
      .array(
        z
          .object({
            id: z.string().regex(new RegExp('^[0-9a-f]{64}$')),
            title: z
              .union([
                z
                  .string()
                  .min(1)
                  .max(80)
                  .describe('Начало первого сообщения; null, если прочитать чат не удалось.'),
                z.null().describe('Начало первого сообщения; null, если прочитать чат не удалось.'),
              ])
              .describe('Начало первого сообщения; null, если прочитать чат не удалось.'),
            model: z
              .union([
                z
                  .string()
                  .min(1)
                  .max(12)
                  .describe('Короткое имя модели чата; null, если прочитать чат не удалось.'),
                z.null().describe('Короткое имя модели чата; null, если прочитать чат не удалось.'),
              ])
              .describe('Короткое имя модели чата; null, если прочитать чат не удалось.'),
          })
          .strict(),
      )
      .max(3),
    newConversationModel: z
      .string()
      .min(1)
      .max(12)
      .describe('Короткое имя модели, на которой начнётся новый чат.'),
  })
  .strict();

export const sendMessageRequestSchema = z
  .object({
    text: z
      .string()
      .regex(new RegExp('\\S'))
      .min(1)
      .max(2000)
      .describe(
        'Текст сообщения. Пробелы по краям удаляются сервером до проверки длины.\nВерхняя граница 2000 символов; действующий лимит — `maxMessageTokens` токенов из настроек (FR-49).\n',
      ),
    conversationId: z
      .string()
      .regex(new RegExp('^[0-9a-f]{64}$'))
      .describe(
        'Разговор, в который отправляется сообщение. Нет поля — сервер создаёт новый разговор.',
      )
      .optional(),
  })
  .strict();

export const sendMessageResponseSchema = z
  .object({
    reply: z
      .string()
      .min(1)
      .max(4000)
      .describe(
        'Ответ модели простым текстом (FR-04, FR-11). Клиент выводит его только как текст (FR-05).',
      ),
    conversationId: z
      .string()
      .regex(new RegExp('^[0-9a-f]{64}$'))
      .describe(
        'Разговор, в котором сохранена пара; клиент запоминает его для следующих сообщений.',
      ),
    model: z
      .string()
      .min(1)
      .max(40)
      .describe('Название модели разговора для подписи у ответа (FR-158).'),
  })
  .strict();

export const conversationMessagesSchema = z
  .object({
    messages: z
      .array(
        z
          .object({
            text: z.string().min(1).max(2000).describe('Вопрос посетителя.'),
            reply: z
              .string()
              .min(1)
              .max(4000)
              .describe('Ответ модели. Клиент выводит его только как текст (FR-05).'),
          })
          .strict(),
      )
      .max(100)
      .describe('Пары «вопрос — ответ» от старых к новым.'),
    truncated: z
      .boolean()
      .describe('true, если более старые пары удалены из истории и не показываются (NFR-12).'),
    model: z
      .string()
      .min(1)
      .max(40)
      .describe(
        'Название модели разговора для подписи у ответов (FR-158). У разговора одна модель.',
      ),
  })
  .strict();

export const publicSettingsSchema = z
  .object({
    maxMessageLength: z
      .number()
      .int()
      .gte(300)
      .lte(1800)
      .describe(
        'Лимит длины сообщения на странице, символов; равен `maxMessageTokens` × 3 (FR-49).',
      ),
    maxMessageTokens: z
      .number()
      .int()
      .gte(100)
      .lte(600)
      .describe(
        'Действующий лимит длины сообщения посетителя, токенов; его проверяет сервер (FR-49).',
      ),
    retentionDays: z
      .number()
      .int()
      .gte(1)
      .lte(7)
      .describe('Сколько дней хранится разговор после последнего сообщения (FR-40).'),
  })
  .strict();

export const settingsValuesSchema = z
  .object({
    promptBudgetTokens: z
      .number()
      .int()
      .gte(2000)
      .lte(12000)
      .describe('Бюджет промпта ответа, токенов (FR-50).'),
    windowMaxTokens: z
      .number()
      .int()
      .gte(500)
      .lte(8000)
      .describe('Окно, токенов: при превышении — фолд (FR-45).'),
    windowAfterFoldTokens: z
      .number()
      .int()
      .gte(0)
      .lte(7900)
      .describe('Окно после фолда, токенов; меньше окна хотя бы на 100.'),
    summaryLengthTokens: z
      .number()
      .int()
      .gte(150)
      .lte(1000)
      .describe('Длина сводки, токенов (FR-48).'),
    maxMessageTokens: z
      .number()
      .int()
      .gte(100)
      .lte(600)
      .describe('Длина сообщения посетителя, токенов (FR-49).'),
    replyMaxTokens: z.number().int().gte(100).lte(800).describe('max_tokens ответа.'),
    replyTemperature: z.number().gte(0).lte(1).describe('temperature ответа, шаг 0,1.'),
    summaryTemperature: z
      .number()
      .gte(0)
      .lte(1)
      .describe('temperature фолда и компактинга, шаг 0,1.'),
    retentionDays: z.number().int().gte(1).lte(7).describe('Срок хранения разговора, дней.'),
    recallTokens: z
      .number()
      .int()
      .gte(0)
      .lte(1000)
      .describe(
        'Результаты инструмента search_history, токенов: общий лимит на все поиски одного сообщения; по умолчанию 500, 0 выключает поиск (этап 10, FR-110; до этапа 10 — блок «Из памяти», FR-65).',
      )
      .optional(),
    driftWarningPercent: z
      .number()
      .int()
      .gte(1)
      .lte(20)
      .describe(
        'Порог предупреждения tokens.accuracy_drift: расхождение токенизатора с usage.prompt_tokens, процентов; по умолчанию 3 (FR-78, FR-81).',
      )
      .optional(),
    compressAtPercent: z
      .number()
      .int()
      .gte(50)
      .lte(70)
      .describe(
        'Порог раннего сжатия: фолд, если промпт ответа с подгрузкой наибольшего размера больше этой доли бюджета, процентов; по умолчанию 60 (FR-82, FR-83).',
      )
      .optional(),
    pinnedFactsTokens: z
      .number()
      .int()
      .gte(0)
      .lte(1000)
      .describe(
        'Блок закреплённых фактов в промпте ответа, токенов: новейшие действующие факты целиком; по умолчанию 300, 0 выключает блок, извлечение продолжается (FR-93, FR-102).',
      )
      .optional(),
    historySearches: z
      .number()
      .int()
      .gte(0)
      .lte(9)
      .describe(
        'Сколько раз модель может вызвать инструменты поиска, search_history и search_documents вместе, на одно сообщение; по умолчанию 1, 0 выключает инструменты. После лимита последний вызов идёт без них (FR-113, FR-122, FR-258).',
      )
      .optional(),
    documentTokens: z
      .number()
      .int()
      .gte(0)
      .lte(3000)
      .describe(
        'Найденное в документах, токенов: общий лимит на поиск до ответа и search_documents одного сообщения; по умолчанию 1500, 0 выключает поиск по документам (FR-259).',
      )
      .optional(),
  })
  .strict()
  .describe(
    'Изменяемые параметры (FR-30, FR-44, FR-65). Длины — в токенах модели. Границы повторены в `AdminSettings.bounds`.\n`max_tokens` вызова сводки не задаётся: он равен `summaryLengthTokens` + 100 (этап 9: сводка больше\nне извлекает факты, запас 700 на факты убран, FR-101). `max_tokens` вызова извлечения фактов — 400 (FR-104).\n`recallTokens` (этап 6), `driftWarningPercent` (этап 7), `compressAtPercent` (этап 8), `pinnedFactsTokens` (этап 9), `historySearches` (этап 10) и `documentTokens` (4.5.0) необязательны в запросе для совместимости:\nесли поля нет, сохраняется действующее значение. В ответах сервера они есть всегда.\n',
  );

export const promptsSchema = z
  .object({
    system: z.string().min(1).max(3000).describe('Системный промпт ответа.'),
    summarize: z.string().min(1).max(3000).describe('Промпт фолда.'),
    compact: z.string().min(1).max(3000).describe('Промпт компактинга.'),
    extract: z
      .string()
      .min(1)
      .max(3000)
      .describe('Промпт извлечения закреплённых фактов (FR-96, FR-97).')
      .optional(),
  })
  .strict()
  .describe(
    'Тексты промптов (FR-32). Пробелы по краям удаляются сервером до проверки длины.\n`extract` (этап 9, FR-103) необязателен в запросе для совместимости: если его нет, сохраняется\nдействующий текст. В ответах сервера он есть всегда.\n',
  );

export const replyModelIdSchema = z
  .enum(['llama-4-scout', 'gpt-oss-20b', 'gemma-4-26b'])
  .describe('Короткое имя модели ответа (FR-145). Список моделей — `AdminSettings.replyModels`.');

export const modelSettingsSchema = z
  .object({
    values: z
      .object({
        promptBudgetTokens: z.number().int().gte(2000).lte(12000),
        replyMaxTokens: z.number().int().gte(100).lte(800),
        replyTemperature: z.number().gte(0).lte(1),
        historySearches: z.number().int().gte(0).lte(9),
      })
      .strict(),
    prompts: z.object({ system: z.string().min(1).max(3000) }).strict(),
  })
  .strict()
  .describe(
    'Свои настройки ответа одной модели (FR-159). Остальные параметры общие и лежат в `values` и `prompts`.',
  );

export const modelSettingsByIdSchema = z
  .object({
    'gpt-oss-20b': z
      .object({
        values: z
          .object({
            promptBudgetTokens: z.number().int().gte(2000).lte(12000),
            replyMaxTokens: z.number().int().gte(100).lte(800),
            replyTemperature: z.number().gte(0).lte(1),
            historySearches: z.number().int().gte(0).lte(9),
          })
          .strict(),
        prompts: z.object({ system: z.string().min(1).max(3000) }).strict(),
      })
      .strict()
      .describe(
        'Свои настройки ответа одной модели (FR-159). Остальные параметры общие и лежат в `values` и `prompts`.',
      ),
    'gemma-4-26b': z
      .object({
        values: z
          .object({
            promptBudgetTokens: z.number().int().gte(2000).lte(12000),
            replyMaxTokens: z.number().int().gte(100).lte(800),
            replyTemperature: z.number().gte(0).lte(1),
            historySearches: z.number().int().gte(0).lte(9),
          })
          .strict(),
        prompts: z.object({ system: z.string().min(1).max(3000) }).strict(),
      })
      .strict()
      .describe(
        'Свои настройки ответа одной модели (FR-159). Остальные параметры общие и лежат в `values` и `prompts`.',
      )
      .optional(),
  })
  .strict()
  .describe(
    'Настройки моделей, кроме Llama 4 Scout: её настройки лежат в `values` и `prompts.system`.\nВ запросе сохранения необязательны: если поля нет, сохраняются действующие (FR-161).\ngemma-4-26b в ответе есть всегда, а в запросе может отсутствовать: страница, открытая до\nрелиза этой модели, её не присылает (FR-264).\n',
  );

export const updateSettingsRequestSchema = z
  .object({
    version: z
      .number()
      .int()
      .gte(0)
      .describe('Версия, которую клиент получил в последнем ответе (FR-35).'),
    values: z
      .object({
        promptBudgetTokens: z
          .number()
          .int()
          .gte(2000)
          .lte(12000)
          .describe('Бюджет промпта ответа, токенов (FR-50).'),
        windowMaxTokens: z
          .number()
          .int()
          .gte(500)
          .lte(8000)
          .describe('Окно, токенов: при превышении — фолд (FR-45).'),
        windowAfterFoldTokens: z
          .number()
          .int()
          .gte(0)
          .lte(7900)
          .describe('Окно после фолда, токенов; меньше окна хотя бы на 100.'),
        summaryLengthTokens: z
          .number()
          .int()
          .gte(150)
          .lte(1000)
          .describe('Длина сводки, токенов (FR-48).'),
        maxMessageTokens: z
          .number()
          .int()
          .gte(100)
          .lte(600)
          .describe('Длина сообщения посетителя, токенов (FR-49).'),
        replyMaxTokens: z.number().int().gte(100).lte(800).describe('max_tokens ответа.'),
        replyTemperature: z.number().gte(0).lte(1).describe('temperature ответа, шаг 0,1.'),
        summaryTemperature: z
          .number()
          .gte(0)
          .lte(1)
          .describe('temperature фолда и компактинга, шаг 0,1.'),
        retentionDays: z.number().int().gte(1).lte(7).describe('Срок хранения разговора, дней.'),
        recallTokens: z
          .number()
          .int()
          .gte(0)
          .lte(1000)
          .describe(
            'Результаты инструмента search_history, токенов: общий лимит на все поиски одного сообщения; по умолчанию 500, 0 выключает поиск (этап 10, FR-110; до этапа 10 — блок «Из памяти», FR-65).',
          )
          .optional(),
        driftWarningPercent: z
          .number()
          .int()
          .gte(1)
          .lte(20)
          .describe(
            'Порог предупреждения tokens.accuracy_drift: расхождение токенизатора с usage.prompt_tokens, процентов; по умолчанию 3 (FR-78, FR-81).',
          )
          .optional(),
        compressAtPercent: z
          .number()
          .int()
          .gte(50)
          .lte(70)
          .describe(
            'Порог раннего сжатия: фолд, если промпт ответа с подгрузкой наибольшего размера больше этой доли бюджета, процентов; по умолчанию 60 (FR-82, FR-83).',
          )
          .optional(),
        pinnedFactsTokens: z
          .number()
          .int()
          .gte(0)
          .lte(1000)
          .describe(
            'Блок закреплённых фактов в промпте ответа, токенов: новейшие действующие факты целиком; по умолчанию 300, 0 выключает блок, извлечение продолжается (FR-93, FR-102).',
          )
          .optional(),
        historySearches: z
          .number()
          .int()
          .gte(0)
          .lte(9)
          .describe(
            'Сколько раз модель может вызвать инструменты поиска, search_history и search_documents вместе, на одно сообщение; по умолчанию 1, 0 выключает инструменты. После лимита последний вызов идёт без них (FR-113, FR-122, FR-258).',
          )
          .optional(),
        documentTokens: z
          .number()
          .int()
          .gte(0)
          .lte(3000)
          .describe(
            'Найденное в документах, токенов: общий лимит на поиск до ответа и search_documents одного сообщения; по умолчанию 1500, 0 выключает поиск по документам (FR-259).',
          )
          .optional(),
      })
      .strict()
      .describe(
        'Изменяемые параметры (FR-30, FR-44, FR-65). Длины — в токенах модели. Границы повторены в `AdminSettings.bounds`.\n`max_tokens` вызова сводки не задаётся: он равен `summaryLengthTokens` + 100 (этап 9: сводка больше\nне извлекает факты, запас 700 на факты убран, FR-101). `max_tokens` вызова извлечения фактов — 400 (FR-104).\n`recallTokens` (этап 6), `driftWarningPercent` (этап 7), `compressAtPercent` (этап 8), `pinnedFactsTokens` (этап 9), `historySearches` (этап 10) и `documentTokens` (4.5.0) необязательны в запросе для совместимости:\nесли поля нет, сохраняется действующее значение. В ответах сервера они есть всегда.\n',
      ),
    prompts: z
      .object({
        system: z.string().min(1).max(3000).describe('Системный промпт ответа.'),
        summarize: z.string().min(1).max(3000).describe('Промпт фолда.'),
        compact: z.string().min(1).max(3000).describe('Промпт компактинга.'),
        extract: z
          .string()
          .min(1)
          .max(3000)
          .describe('Промпт извлечения закреплённых фактов (FR-96, FR-97).')
          .optional(),
      })
      .strict()
      .describe(
        'Тексты промптов (FR-32). Пробелы по краям удаляются сервером до проверки длины.\n`extract` (этап 9, FR-103) необязателен в запросе для совместимости: если его нет, сохраняется\nдействующий текст. В ответах сервера он есть всегда.\n',
      ),
    activeModel: z
      .enum(['llama-4-scout', 'gpt-oss-20b', 'gemma-4-26b'])
      .describe(
        'Короткое имя модели ответа (FR-145). Список моделей — `AdminSettings.replyModels`.',
      )
      .optional(),
    models: z
      .object({
        'gpt-oss-20b': z
          .object({
            values: z
              .object({
                promptBudgetTokens: z.number().int().gte(2000).lte(12000),
                replyMaxTokens: z.number().int().gte(100).lte(800),
                replyTemperature: z.number().gte(0).lte(1),
                historySearches: z.number().int().gte(0).lte(9),
              })
              .strict(),
            prompts: z.object({ system: z.string().min(1).max(3000) }).strict(),
          })
          .strict()
          .describe(
            'Свои настройки ответа одной модели (FR-159). Остальные параметры общие и лежат в `values` и `prompts`.',
          ),
        'gemma-4-26b': z
          .object({
            values: z
              .object({
                promptBudgetTokens: z.number().int().gte(2000).lte(12000),
                replyMaxTokens: z.number().int().gte(100).lte(800),
                replyTemperature: z.number().gte(0).lte(1),
                historySearches: z.number().int().gte(0).lte(9),
              })
              .strict(),
            prompts: z.object({ system: z.string().min(1).max(3000) }).strict(),
          })
          .strict()
          .describe(
            'Свои настройки ответа одной модели (FR-159). Остальные параметры общие и лежат в `values` и `prompts`.',
          )
          .optional(),
      })
      .strict()
      .describe(
        'Настройки моделей, кроме Llama 4 Scout: её настройки лежат в `values` и `prompts.system`.\nВ запросе сохранения необязательны: если поля нет, сохраняются действующие (FR-161).\ngemma-4-26b в ответе есть всегда, а в запросе может отсутствовать: страница, открытая до\nрелиза этой модели, её не присылает (FR-264).\n',
      )
      .optional(),
  })
  .strict();

export const adminSettingsSchema = z
  .object({
    version: z
      .number()
      .int()
      .gte(0)
      .describe('Номер версии настроек; 0 — ещё не сохранялись, действуют значения по умолчанию.'),
    updatedAt: z
      .union([
        z
          .string()
          .datetime({ offset: true })
          .describe('Время последнего сохранения; null, если не сохранялись.'),
        z.null().describe('Время последнего сохранения; null, если не сохранялись.'),
      ])
      .describe('Время последнего сохранения; null, если не сохранялись.'),
    values: z
      .object({
        promptBudgetTokens: z
          .number()
          .int()
          .gte(2000)
          .lte(12000)
          .describe('Бюджет промпта ответа, токенов (FR-50).'),
        windowMaxTokens: z
          .number()
          .int()
          .gte(500)
          .lte(8000)
          .describe('Окно, токенов: при превышении — фолд (FR-45).'),
        windowAfterFoldTokens: z
          .number()
          .int()
          .gte(0)
          .lte(7900)
          .describe('Окно после фолда, токенов; меньше окна хотя бы на 100.'),
        summaryLengthTokens: z
          .number()
          .int()
          .gte(150)
          .lte(1000)
          .describe('Длина сводки, токенов (FR-48).'),
        maxMessageTokens: z
          .number()
          .int()
          .gte(100)
          .lte(600)
          .describe('Длина сообщения посетителя, токенов (FR-49).'),
        replyMaxTokens: z.number().int().gte(100).lte(800).describe('max_tokens ответа.'),
        replyTemperature: z.number().gte(0).lte(1).describe('temperature ответа, шаг 0,1.'),
        summaryTemperature: z
          .number()
          .gte(0)
          .lte(1)
          .describe('temperature фолда и компактинга, шаг 0,1.'),
        retentionDays: z.number().int().gte(1).lte(7).describe('Срок хранения разговора, дней.'),
        recallTokens: z
          .number()
          .int()
          .gte(0)
          .lte(1000)
          .describe(
            'Результаты инструмента search_history, токенов: общий лимит на все поиски одного сообщения; по умолчанию 500, 0 выключает поиск (этап 10, FR-110; до этапа 10 — блок «Из памяти», FR-65).',
          )
          .optional(),
        driftWarningPercent: z
          .number()
          .int()
          .gte(1)
          .lte(20)
          .describe(
            'Порог предупреждения tokens.accuracy_drift: расхождение токенизатора с usage.prompt_tokens, процентов; по умолчанию 3 (FR-78, FR-81).',
          )
          .optional(),
        compressAtPercent: z
          .number()
          .int()
          .gte(50)
          .lte(70)
          .describe(
            'Порог раннего сжатия: фолд, если промпт ответа с подгрузкой наибольшего размера больше этой доли бюджета, процентов; по умолчанию 60 (FR-82, FR-83).',
          )
          .optional(),
        pinnedFactsTokens: z
          .number()
          .int()
          .gte(0)
          .lte(1000)
          .describe(
            'Блок закреплённых фактов в промпте ответа, токенов: новейшие действующие факты целиком; по умолчанию 300, 0 выключает блок, извлечение продолжается (FR-93, FR-102).',
          )
          .optional(),
        historySearches: z
          .number()
          .int()
          .gte(0)
          .lte(9)
          .describe(
            'Сколько раз модель может вызвать инструменты поиска, search_history и search_documents вместе, на одно сообщение; по умолчанию 1, 0 выключает инструменты. После лимита последний вызов идёт без них (FR-113, FR-122, FR-258).',
          )
          .optional(),
        documentTokens: z
          .number()
          .int()
          .gte(0)
          .lte(3000)
          .describe(
            'Найденное в документах, токенов: общий лимит на поиск до ответа и search_documents одного сообщения; по умолчанию 1500, 0 выключает поиск по документам (FR-259).',
          )
          .optional(),
      })
      .strict()
      .describe(
        'Изменяемые параметры (FR-30, FR-44, FR-65). Длины — в токенах модели. Границы повторены в `AdminSettings.bounds`.\n`max_tokens` вызова сводки не задаётся: он равен `summaryLengthTokens` + 100 (этап 9: сводка больше\nне извлекает факты, запас 700 на факты убран, FR-101). `max_tokens` вызова извлечения фактов — 400 (FR-104).\n`recallTokens` (этап 6), `driftWarningPercent` (этап 7), `compressAtPercent` (этап 8), `pinnedFactsTokens` (этап 9), `historySearches` (этап 10) и `documentTokens` (4.5.0) необязательны в запросе для совместимости:\nесли поля нет, сохраняется действующее значение. В ответах сервера они есть всегда.\n',
      ),
    prompts: z
      .object({
        system: z.string().min(1).max(3000).describe('Системный промпт ответа.'),
        summarize: z.string().min(1).max(3000).describe('Промпт фолда.'),
        compact: z.string().min(1).max(3000).describe('Промпт компактинга.'),
        extract: z
          .string()
          .min(1)
          .max(3000)
          .describe('Промпт извлечения закреплённых фактов (FR-96, FR-97).')
          .optional(),
      })
      .strict()
      .describe(
        'Тексты промптов (FR-32). Пробелы по краям удаляются сервером до проверки длины.\n`extract` (этап 9, FR-103) необязателен в запросе для совместимости: если его нет, сохраняется\nдействующий текст. В ответах сервера он есть всегда.\n',
      ),
    activeModel: z
      .enum(['llama-4-scout', 'gpt-oss-20b', 'gemma-4-26b'])
      .describe(
        'Короткое имя модели ответа (FR-145). Список моделей — `AdminSettings.replyModels`.',
      ),
    models: z
      .object({
        'gpt-oss-20b': z
          .object({
            values: z
              .object({
                promptBudgetTokens: z.number().int().gte(2000).lte(12000),
                replyMaxTokens: z.number().int().gte(100).lte(800),
                replyTemperature: z.number().gte(0).lte(1),
                historySearches: z.number().int().gte(0).lte(9),
              })
              .strict(),
            prompts: z.object({ system: z.string().min(1).max(3000) }).strict(),
          })
          .strict()
          .describe(
            'Свои настройки ответа одной модели (FR-159). Остальные параметры общие и лежат в `values` и `prompts`.',
          ),
        'gemma-4-26b': z
          .object({
            values: z
              .object({
                promptBudgetTokens: z.number().int().gte(2000).lte(12000),
                replyMaxTokens: z.number().int().gte(100).lte(800),
                replyTemperature: z.number().gte(0).lte(1),
                historySearches: z.number().int().gte(0).lte(9),
              })
              .strict(),
            prompts: z.object({ system: z.string().min(1).max(3000) }).strict(),
          })
          .strict()
          .describe(
            'Свои настройки ответа одной модели (FR-159). Остальные параметры общие и лежат в `values` и `prompts`.',
          )
          .optional(),
      })
      .strict()
      .describe(
        'Настройки моделей, кроме Llama 4 Scout: её настройки лежат в `values` и `prompts.system`.\nВ запросе сохранения необязательны: если поля нет, сохраняются действующие (FR-161).\ngemma-4-26b в ответе есть всегда, а в запросе может отсутствовать: страница, открытая до\nрелиза этой модели, её не присылает (FR-264).\n',
      ),
    replyModels: z
      .array(
        z
          .object({
            id: z
              .enum(['llama-4-scout', 'gpt-oss-20b', 'gemma-4-26b'])
              .describe(
                'Короткое имя модели ответа (FR-145). Список моделей — `AdminSettings.replyModels`.',
              ),
            name: z.string().min(1).max(40),
            inputNeuronsPerMillion: z.number().gt(0),
            outputNeuronsPerMillion: z.number().gt(0),
            reasoningTokens: z
              .number()
              .int()
              .gte(0)
              .describe('Запас max_tokens на рассуждения сверх длины ответа (FR-152).'),
            systemTokens: z
              .number()
              .int()
              .gte(0)
              .describe(
                'Длина действующего промпта System модели по токенизатору Llama 4 (FR-157).',
              ),
            defaults: z
              .object({
                values: z
                  .object({
                    promptBudgetTokens: z.number().int().gte(2000).lte(12000),
                    replyMaxTokens: z.number().int().gte(100).lte(800),
                    replyTemperature: z.number().gte(0).lte(1),
                    historySearches: z.number().int().gte(0).lte(9),
                  })
                  .strict(),
                prompts: z.object({ system: z.string().min(1).max(3000) }).strict(),
              })
              .strict()
              .describe(
                'Свои настройки ответа одной модели (FR-159). Остальные параметры общие и лежат в `values` и `prompts`.',
              ),
          })
          .strict(),
      )
      .min(1)
      .describe('Все модели ответа для списка в админке и оценки стоимости (FR-150, FR-156).'),
    promptTokens: z
      .object({
        exact: z.boolean(),
        system: z.number().int().gte(0),
        summarize: z.number().int().gte(0),
        compact: z.number().int().gte(0),
        extract: z.number().int().gte(0),
      })
      .strict()
      .describe(
        'Длина действующих промптов в токенах (FR-51). `exact` — false, если токенизатор не загрузился\nи числа — оценка сверху «байты UTF-8 / 1,5» (FR-53).\n',
      ),
    defaults: z
      .object({
        values: z
          .object({
            promptBudgetTokens: z
              .number()
              .int()
              .gte(2000)
              .lte(12000)
              .describe('Бюджет промпта ответа, токенов (FR-50).'),
            windowMaxTokens: z
              .number()
              .int()
              .gte(500)
              .lte(8000)
              .describe('Окно, токенов: при превышении — фолд (FR-45).'),
            windowAfterFoldTokens: z
              .number()
              .int()
              .gte(0)
              .lte(7900)
              .describe('Окно после фолда, токенов; меньше окна хотя бы на 100.'),
            summaryLengthTokens: z
              .number()
              .int()
              .gte(150)
              .lte(1000)
              .describe('Длина сводки, токенов (FR-48).'),
            maxMessageTokens: z
              .number()
              .int()
              .gte(100)
              .lte(600)
              .describe('Длина сообщения посетителя, токенов (FR-49).'),
            replyMaxTokens: z.number().int().gte(100).lte(800).describe('max_tokens ответа.'),
            replyTemperature: z.number().gte(0).lte(1).describe('temperature ответа, шаг 0,1.'),
            summaryTemperature: z
              .number()
              .gte(0)
              .lte(1)
              .describe('temperature фолда и компактинга, шаг 0,1.'),
            retentionDays: z
              .number()
              .int()
              .gte(1)
              .lte(7)
              .describe('Срок хранения разговора, дней.'),
            recallTokens: z
              .number()
              .int()
              .gte(0)
              .lte(1000)
              .describe(
                'Результаты инструмента search_history, токенов: общий лимит на все поиски одного сообщения; по умолчанию 500, 0 выключает поиск (этап 10, FR-110; до этапа 10 — блок «Из памяти», FR-65).',
              )
              .optional(),
            driftWarningPercent: z
              .number()
              .int()
              .gte(1)
              .lte(20)
              .describe(
                'Порог предупреждения tokens.accuracy_drift: расхождение токенизатора с usage.prompt_tokens, процентов; по умолчанию 3 (FR-78, FR-81).',
              )
              .optional(),
            compressAtPercent: z
              .number()
              .int()
              .gte(50)
              .lte(70)
              .describe(
                'Порог раннего сжатия: фолд, если промпт ответа с подгрузкой наибольшего размера больше этой доли бюджета, процентов; по умолчанию 60 (FR-82, FR-83).',
              )
              .optional(),
            pinnedFactsTokens: z
              .number()
              .int()
              .gte(0)
              .lte(1000)
              .describe(
                'Блок закреплённых фактов в промпте ответа, токенов: новейшие действующие факты целиком; по умолчанию 300, 0 выключает блок, извлечение продолжается (FR-93, FR-102).',
              )
              .optional(),
            historySearches: z
              .number()
              .int()
              .gte(0)
              .lte(9)
              .describe(
                'Сколько раз модель может вызвать инструменты поиска, search_history и search_documents вместе, на одно сообщение; по умолчанию 1, 0 выключает инструменты. После лимита последний вызов идёт без них (FR-113, FR-122, FR-258).',
              )
              .optional(),
            documentTokens: z
              .number()
              .int()
              .gte(0)
              .lte(3000)
              .describe(
                'Найденное в документах, токенов: общий лимит на поиск до ответа и search_documents одного сообщения; по умолчанию 1500, 0 выключает поиск по документам (FR-259).',
              )
              .optional(),
          })
          .strict()
          .describe(
            'Изменяемые параметры (FR-30, FR-44, FR-65). Длины — в токенах модели. Границы повторены в `AdminSettings.bounds`.\n`max_tokens` вызова сводки не задаётся: он равен `summaryLengthTokens` + 100 (этап 9: сводка больше\nне извлекает факты, запас 700 на факты убран, FR-101). `max_tokens` вызова извлечения фактов — 400 (FR-104).\n`recallTokens` (этап 6), `driftWarningPercent` (этап 7), `compressAtPercent` (этап 8), `pinnedFactsTokens` (этап 9), `historySearches` (этап 10) и `documentTokens` (4.5.0) необязательны в запросе для совместимости:\nесли поля нет, сохраняется действующее значение. В ответах сервера они есть всегда.\n',
          ),
        prompts: z
          .object({
            system: z.string().min(1).max(3000).describe('Системный промпт ответа.'),
            summarize: z.string().min(1).max(3000).describe('Промпт фолда.'),
            compact: z.string().min(1).max(3000).describe('Промпт компактинга.'),
            extract: z
              .string()
              .min(1)
              .max(3000)
              .describe('Промпт извлечения закреплённых фактов (FR-96, FR-97).')
              .optional(),
          })
          .strict()
          .describe(
            'Тексты промптов (FR-32). Пробелы по краям удаляются сервером до проверки длины.\n`extract` (этап 9, FR-103) необязателен в запросе для совместимости: если его нет, сохраняется\nдействующий текст. В ответах сервера он есть всегда.\n',
          ),
      })
      .strict()
      .describe('Значения по умолчанию; промпты — файлы src/prompts/web-chat/ (FR-32).'),
    bounds: z
      .record(z.string(), z.object({ min: z.number(), max: z.number(), step: z.number() }).strict())
      .describe('Границы каждого параметра по имени из `SettingsValues`, для подсказок у полей.'),
    readOnly: z
      .object({
        model: z.string().describe('Модель памяти: сжатие и извлечение фактов (FR-149).'),
        attempts: z.number().int(),
        replyTimeoutSeconds: z.number().int(),
        summaryTimeoutSeconds: z.number().int(),
        browserTimeoutSeconds: z.number().int(),
        rateLimitRequests: z.number().int(),
        rateLimitPeriodSeconds: z.number().int(),
        historyMaxPairs: z
          .number()
          .int()
          .describe(
            'Сколько последних пар показывает история; хранятся все пары разговора (FR-56, FR-57).',
          ),
      })
      .strict()
      .describe('Параметры только для чтения (FR-33).'),
    changes: z
      .array(
        z
          .object({
            version: z.number().int().gte(1),
            changedAt: z.string().datetime({ offset: true }),
            kind: z
              .enum(['saved', 'convertedToTokens'])
              .describe(
                '`saved` — сохранение в админке; `convertedToTokens` — перевод настроек этапа 4 в токены\nпри первом чтении (FR-54).\n',
              ),
            fields: z
              .array(
                z
                  .object({
                    field: z.string(),
                    from: z.union([z.number(), z.string()]),
                    to: z.union([z.number(), z.string()]),
                  })
                  .strict(),
              )
              .describe('Изменённые поля, например `values.windowMaxTokens` или `prompts.system`.'),
          })
          .strict(),
      )
      .max(20)
      .describe(
        'Журнал изменений, новые записи первыми (FR-38). Без IP-адреса и сведений о том, кто сохранил.',
      ),
  })
  .strict();

export const tokenAccuracySchema = z
  .object({
    samples: z.number().int().gte(0).lte(100),
    tokenizerRatio: z.union([z.number().gt(0), z.null()]),
    roughRatio: z.union([z.number().gt(0), z.null()]),
    minRatio: z.union([z.number().gt(0), z.null()]),
    maxRatio: z.union([z.number().gt(0), z.null()]),
    driftWarningPercent: z.number().int().gte(1).lte(20).describe('Действующий порог (FR-81).'),
    withinThreshold: z.number().int().gte(0).lte(100),
    updatedAt: z
      .union([
        z
          .string()
          .datetime({ offset: true })
          .describe('Время последнего образца; null, если образцов нет.'),
        z.null().describe('Время последнего образца; null, если образцов нет.'),
      ])
      .describe('Время последнего образца; null, если образцов нет.'),
  })
  .strict()
  .describe(
    'Точность подсчёта токенов по последним ответам (FR-79). Отношения округлены до трёх знаков.\n`tokenizerRatio` = Σ факт / Σ токенизатор; `roughRatio` = Σ факт / Σ грубая оценка;\n`minRatio` и `maxRatio` — по отдельным ответам «факт / токенизатор»;\n`withinThreshold` — ответы, где |факт / токенизатор − 1| не больше `driftWarningPercent` / 100.\n',
  );

export const problemSchema = z
  .object({
    type: z.string().describe('Относительная ссылка вида /problems/<code-in-kebab-case>.'),
    title: z.string(),
    status: z.number().int(),
    detail: z.string().optional(),
    field: z
      .string()
      .describe('Для VALIDATION_ERROR операции updateAdminSettings — первое неверное поле.')
      .optional(),
    resetAt: z
      .string()
      .datetime({ offset: true })
      .describe('Для DAILY_LIMIT_REACHED — когда лимит сбросится.')
      .optional(),
    code: z.enum([
      'INVALID_JSON',
      'VALIDATION_ERROR',
      'PAYLOAD_TOO_LARGE',
      'UNSUPPORTED_MEDIA_TYPE',
      'RATE_LIMITED',
      'INTERNAL_ERROR',
      'MODEL_BAD_OUTPUT',
      'MODEL_UNAVAILABLE',
      'CONVERSATION_NOT_FOUND',
      'USER_NOT_FOUND',
      'CALL_NOT_FOUND',
      'DOCUMENT_NOT_FOUND',
      'DOCUMENT_EXISTS',
      'CANNOT_DELETE_SELF',
      'UNAUTHENTICATED',
      'FORBIDDEN',
      'DAILY_LIMIT_REACHED',
      'CHAT_LIMIT_REACHED',
      'SETTINGS_CONFLICT',
      'SETTINGS_UNAVAILABLE',
    ]),
  })
  .describe('Ошибка в формате RFC 9457 (CON-05).');
