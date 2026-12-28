// Словарь текстов админки (UI-05). Язык один, английский.

import { en } from './en.js';

export const adminEn = {
  letteringAurebeshMark: en.letteringAurebeshMark,
  letteringEnglishMark: en.letteringEnglishMark,
  letteringToAurebesh: en.letteringToAurebesh,
  letteringToEnglish: en.letteringToEnglish,
  themeToDark: en.themeToDark,
  themeToLight: en.themeToLight,
  retry: en.retry,
  title: 'admin',
  backToChat: 'Back to chat',
  signedOut:
    'Your session or admin access has ended. Copy your changes, then sign in again in another tab and press Save.',
  loading: 'Loading settings…',
  loadFailed: "Couldn't load settings.",
  groupReplyModel: 'Reply model',
  replyModelLabel: 'View model settings',
  // Какие поля свои у каждой модели (FR-159).
  replyModelHint:
    'Prompt budget, History searches, Reply max_tokens, Reply temperature and System prompt below belong to this model. Everything else is shared.',
  activeModelLabel: 'Model for new chats',
  activeModelHint: 'Started chats keep their model.',
  // Выбор ещё не на сервере: name — модель, которая работает сейчас (FR-167).
  activeModelUnsaved: (name) => `Not saved yet: new chats still use ${name}. Press Save.`,
  // Правки в настройках моделей, которые сейчас не показаны (FR-169).
  otherModelsUnsaved: (names) => `Unsaved changes in ${names.join(', ')}`,
  changed: 'Changed',
  unsavedCount: (count) => `Unsaved changes: ${count}`,
  groupMemory: 'Memory',
  groupLimits: 'Limits',
  groupModel: 'Model',
  groupPrompts: 'Prompts',
  groupReadOnly: 'Read-only',
  groupChanges: 'Recent changes',
  groupAccuracy: 'Token accuracy',
  fields: {
    promptBudgetTokens: 'Prompt budget, tokens',
    windowMaxTokens: 'Window, tokens',
    windowAfterFoldTokens: 'Window after fold, tokens',
    summaryLengthTokens: 'Summary length, tokens',
    recallTokens: 'History search, tokens',
    historySearches: 'History searches per message',
    documentTokens: 'Document tokens',
    pinnedFactsTokens: 'Pinned facts, tokens',
    driftWarningPercent: 'Token drift warning, %',
    compressAtPercent: 'Compress at, % of budget',
    maxMessageTokens: 'Message length, tokens',
    retentionDays: 'Retention, days',
    replyMaxTokens: 'Reply max_tokens',
    replyTemperature: 'Reply temperature',
    summaryTemperature: 'Summary temperature',
  },
  // Подсказки у знака «?» (FR-229): что делает настройка и на что влияет её изменение.
  helpLabel: (field) => `About: ${field}`,
  fieldHelp: {
    promptBudgetTokens:
      'The most text the model can get in one reply call: system prompt, facts, summary, recent messages, search results and the question. More means a better memory but a higher cost.',
    windowMaxTokens:
      'How much of the recent conversation the model sees word for word. When it grows larger, the oldest messages move to the summary.',
    windowAfterFoldTokens:
      'How much of the recent conversation stays word for word after the older messages move to the summary.',
    summaryLengthTokens:
      'The longest summary of older messages. A longer one keeps more details but takes more of the prompt.',
    recallTokens:
      'How much text found in older messages can be added to one reply. 0 turns search off.',
    historySearches:
      'How many times the model can search older messages and documents before it answers. Every search is one more model call.',
    documentTokens:
      'How much text from the documents can be added to one reply. More text gives fuller answers but makes every reply more expensive. 0 turns document search off.',
    pinnedFactsTokens:
      'Space for facts about the visitor, such as name or preferences, that the model sees in every reply. 0 hides them from the model.',
    driftWarningPercent:
      'Writes a warning to the log when our token count differs from the count reported by the model by more than this.',
    compressAtPercent:
      'When the prompt reaches this share of its budget, older messages are summarized early, in the background.',
    maxMessageTokens: 'The longest message a visitor can send.',
    retentionDays: 'A chat is deleted this many days after its last message.',
    replyMaxTokens: 'The longest reply the model can write. A longer reply costs more.',
    replyTemperature:
      'How varied the replies are. Low values give steady, predictable answers, high values give more creative ones.',
    summaryTemperature:
      'How freely the summary is worded. Keep it low so that the summary stays close to the facts.',
  },
  // Пояснения после границ поля (FR-122).
  fieldNotes: {
    recallTokens: 'total for all searches of one message',
    historySearches: '0 turns search off',
    documentTokens: '0 turns document search off',
  },
  // Короткие названия для журнала изменений: «Window: 4000 → 3000». Названия этапа 4
  // (в парах и символах) нужны для старых записей журнала.
  changeLabels: {
    promptBudgetTokens: 'Prompt budget',
    windowMaxTokens: 'Window',
    windowAfterFoldTokens: 'Window after fold',
    summaryLengthTokens: 'Summary length',
    recallTokens: 'History search',
    historySearches: 'History searches per message',
    documentTokens: 'Document tokens',
    pinnedFactsTokens: 'Pinned facts',
    driftWarningPercent: 'Token drift warning',
    compressAtPercent: 'Compress at',
    maxMessageTokens: 'Message length',
    retentionDays: 'Retention',
    replyMaxTokens: 'Reply max_tokens',
    replyTemperature: 'Reply temperature',
    summaryTemperature: 'Summary temperature',
    activeModel: 'Model for new chats',
    windowMaxPairs: 'Window, pairs',
    foldPairs: 'Fold portion, pairs',
    promptBudgetChars: 'Prompt budget, characters',
    summaryMaxChars: 'Summary length, characters',
    maxMessageLength: 'Message length, characters',
    summaryMaxTokens: 'Summary max_tokens',
  },
  convertedToTokens:
    'Converted to tokens: memory limits reset to defaults, prompts and model settings kept',
  // Длина промпта под полем (FR-51); «≈» — оценка, если токенизатор не загрузился (FR-53).
  promptTokens: (count, exact) => (exact ? `${count} tokens` : `≈ ${count} tokens`),
  prompts: {
    system: 'System prompt',
    summarize: 'Summarize prompt',
    compact: 'Compact prompt',
    extract: 'Extract facts prompt',
  },
  promptHints: {
    system: 'Sent first in every reply call.',
    summarize: 'Folds the oldest pairs into the summary.',
    compact: 'Compresses the summary and the whole window when the prompt budget is exceeded.',
    extract: 'Runs after every reply and saves facts about the visitor shown in every prompt.',
  },
  range: (min, max) => `${min}–${max}`,
  resetToDefault: 'Reset to default',
  restoreDefaults: 'Restore all defaults',
  save: 'Save',
  saving: 'Saving…',
  reload: 'Reload',
  saved: 'Saved. New messages use these settings.',
  saveFailed: "Couldn't save. Your changes are kept, press Save to try again.",
  conflict: 'Settings were changed in another tab. Reload to see them.',
  rateLimited: 'Too many saves. Wait a minute and try again.',
  invalid: 'Some values are not accepted. Check the highlighted field.',
  cost: (neurons, messages) =>
    `Estimate: up to ${neurons} neurons per message (with compaction, history searches and fact extraction), about ${messages} such messages per day on the free 10,000-neuron quota.`,
  // Распределение бюджета промпта (FR-85): слагаемые правила сервера и порог раннего сжатия.
  budgetBreakdown: ({ parts, total, budget, threshold, pinned }) => {
    const sum = `System prompt ${parts.system} + summary ${parts.summary} + search ${parts.recall} + window ${parts.window} + message ${parts.message} + reserve ${parts.reserve} = ${total} of ${budget} tokens.`;
    const over = total > budget ? ' Over the budget: saving will be rejected.' : '';
    const at = threshold
      ? ` Compression at ${threshold.percent} % = ${threshold.tokens} tokens.`
      : '';
    const facts =
      pinned === undefined
        ? ''
        : ` Pinned facts up to ${pinned} tokens, counted in the compression threshold.`;
    return sum + over + at + facts;
  },
  summaryFrequency: (messages) =>
    messages === 1
      ? 'Early compression: a summary call about every message (300-token exchanges).'
      : `Early compression: a summary call about every ${messages} messages (300-token exchanges).`,
  readOnly: {
    model: 'Memory model',
    attempts: 'Attempts per call',
    timeouts: 'Timeouts',
    rateLimit: 'Rate limit',
    history: 'History shown',
  },
  timeouts: (reply, summary, browser) =>
    `reply ${reply} s, summary ${summary} s, browser ${browser} s`,
  rateLimit: (requests, seconds) => `${requests} messages per ${seconds} s per IP`,
  history: (pairs) => `${pairs} pairs`,
  noChanges: 'No changes yet.',
  // Блок точности подсчёта токенов (FR-80): коэффициенты «факт / оценка» по последним ответам.
  accuracyLoading: 'Loading token accuracy…',
  accuracyEmpty: 'No data yet. Samples appear after the next replies.',
  accuracyLoadFailed: "Couldn't load token accuracy.",
  accuracy: {
    samples: 'Measured replies',
    tokenizerRatio: 'Actual / tokenizer',
    range: 'Per-reply range',
    withinThreshold: 'Within threshold',
    roughRatio: 'Actual / rough estimate',
    updatedAt: 'Last sample',
  },
  samples: (count) => (count === 1 ? '1 sample' : `${count} samples`),
  ratioRange: (min, max) => `${min} … ${max}`,
  withinThreshold: (within, total, percent) => `${within} of ${total} within ${percent} %`,
  version: (version) => `Version ${version}`,
  valueChange: (label, from, to) => `${label}: ${from} → ${to}`,
  promptChanged: (name) => `${name} changed`,
  showPromptTexts: 'Show old and new text',
  oldText: 'Old',
  newText: 'New',
};
