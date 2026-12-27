// Страница входа (FR-177): сообщение о неудаче и переход на вход через Google.

import { accountEn as texts } from '../i18n/account-en.js';
import { en } from '../i18n/en.js';
import { applyTexts } from './chat-view.js';
import { setupLetteringToggle } from './lettering.js';
import { setupThemeToggle } from './theme.js';

const byId = (id) => document.getElementById(id);
const setButton = (text) => {
  byId('sign-in-text').textContent = text;
};

function showLoginError() {
  const reason = new URLSearchParams(window.location.search).get('login');
  if (reason === null) return;
  byId('login-error').textContent = texts.loginErrors[reason] ?? texts.loginErrors.failed;
  // После обновления страницы прежняя ошибка уже не относится к делу.
  window.history.replaceState(null, '', '/');
}

applyTexts(document, texts);
setupThemeToggle(byId('theme-toggle'), en);
setupLetteringToggle(byId('lettering-toggle'), en);
showLoginError();
byId('sign-in').addEventListener('click', () => setButton(texts.signingIn));
// Возврат кнопкой «Назад» со страницы Google снова показывает обычную надпись.
window.addEventListener('pageshow', () => setButton(texts.signIn));
setButton(texts.signIn);
