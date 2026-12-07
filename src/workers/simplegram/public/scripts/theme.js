// Переключатель темы (US-03). Начальную тему уже выставил theme-init.js.

const THEME_KEY = 'simplegram.theme';

function saveTheme(theme) {
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch (error) {
    // Хранилище запрещено: тема работает до перезагрузки, затем снова берётся из системы (AC-12).
    console.warn('Theme preference was not saved.', error.name);
  }
}

function updateToggleLabel(button, texts) {
  const isDark = document.documentElement.dataset.theme === 'dark';
  const label = isDark ? texts.themeToLight : texts.themeToDark;
  button.setAttribute('aria-label', label);
  button.title = label;
}

export function setupThemeToggle(button, texts) {
  updateToggleLabel(button, texts);
  button.addEventListener('click', () => {
    const nextTheme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = nextTheme;
    saveTheme(nextTheme);
    updateToggleLabel(button, texts);
  });
}
