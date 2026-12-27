// Страница о данных (FR-208): тот же текст, что под полем ввода, открыта без входа.

import { accountEn } from '../i18n/account-en.js';
import { en } from '../i18n/en.js';
import { loadPublicSettings } from './api-client.js';
import { DEFAULT_LIMITS } from './chat-state.js';
import { applyTexts } from './chat-view.js';
import { setupLetteringToggle } from './lettering.js';
import { setupThemeToggle } from './theme.js';

const byId = (id) => document.getElementById(id);
const showNote = ({ retentionDays }) => {
  byId('privacy-note').textContent = en.privacyNote(retentionDays);
};

applyTexts(document, accountEn);
setupThemeToggle(byId('theme-toggle'), en);
setupLetteringToggle(byId('lettering-toggle'), en);
showNote(DEFAULT_LIMITS);
// Настройки недоступны — остаётся срок по умолчанию (AC-230).
const settings = await loadPublicSettings();
if (settings) showNote(settings);
