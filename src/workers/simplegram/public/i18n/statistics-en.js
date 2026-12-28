// Тексты страницы «Statistics» (UI-05, docs/specs/statistics.md).

import { adminEn } from './admin-en.js';
import { en } from './en.js';

const countOf = (count, one, many) => `${count.toLocaleString('en')} ${count === 1 ? one : many}`;

export const statisticsEn = {
  ...en,
  title: adminEn.title,
  backToChat: adminEn.backToChat,
  loading: 'Loading…',
  loadFailed: "Couldn't load the data.",
  showMore: 'Show more',
  daysTitle: 'Statistics',
  neuronsNote:
    'Neurons are calculated from the model calls of this site. Cloudflare may show more: other use of the same account, such as local tests, is not included here.',
  resetNote: (time) =>
    `Days follow UTC, like the Cloudflare limit. The next reset is at ${time} your time.`,
  noDays: 'No model calls yet.',
  neurons: (count) => `${count} neurons`,
  neuronsOfLimit: (count, limit, percent) => `${count} of ${limit} neurons (${percent}%)`,
  messageCount: (count) => countOf(count, 'message', 'messages'),
  callCount: (count) => countOf(count, 'call', 'calls'),
  tokens: (input, output) => `${input} tokens in, ${output} out`,
  withoutUsage: (count) => `${countOf(count, 'call', 'calls')} without usage`,
  noUsage: 'usage unknown',
  seconds: (value) => `${value} s`,
  backToDays: '← All days',
  byKind: 'By call type',
  byUser: 'By user',
  callType: 'Call type',
  user: 'User',
  calls: 'Calls',
  neuronsColumn: 'Neurons',
  kinds: {
    reply: 'Reply',
    extract: 'Pinned facts',
    fold: 'Summary',
    compact: 'Summary shortening',
    embed: 'Documents',
    search: 'Document search',
  },
  people: { service: 'Release check', deleted: 'Deleted user' },
  outcomes: {
    timeout: 'timed out',
    error: 'failed',
    binding_missing: 'model not connected',
  },
  backToDay: '← Back to day',
  sent: 'Sent to the model',
  received: 'Received from the model',
  partTitle: (name, tokens) => `${name} · ${tokens} tokens`,
  parts: {
    system: 'System prompt',
    tools: 'Tools',
    pinnedFacts: 'Pinned facts',
    summary: 'Summary of older messages',
    window: 'Recent messages',
    documents: 'Found in the documents',
    question: 'Question',
    search: 'Search results',
    data: 'Data',
  },
  roles: { system: 'System', user: 'User', assistant: 'Assistant', tool: 'Tool' },
  noOutput: 'The model did not answer.',
  documentCall: 'The text is not stored here. Open the document in Manage documents.',
  searchCall: 'The text is not stored here. Open the reply call to see what was found.',
  callGone: 'The text is no longer stored: it is deleted together with its chat.',
};
