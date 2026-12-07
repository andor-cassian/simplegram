// Словарь текстов интерфейса (UI-05). Язык один, английский.

export const en = {
  feedLabel: 'Messages',
  emptyFeed: 'No messages yet. Say hello!',
  inputLabel: 'Message',
  send: 'Send',
  retry: 'Retry',
  statusSending: 'Sending…',
  statusFailed: 'Not sent',
  errorOffline: "You're offline. Your message is kept, press Retry.",
  errorServer: 'Something went wrong on our side. Your message is kept, press Retry.',
  errorRejected: 'The message was not accepted. Check its length and press Retry.',
  hintTooLong: 'Message is too long. Shorten it to send.',
  counter: (length, max) => `${length} / ${max}`,
  themeToDark: 'Switch to dark theme',
  themeToLight: 'Switch to light theme',
};
