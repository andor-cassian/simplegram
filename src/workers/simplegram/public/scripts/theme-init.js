// Классический (не модульный) скрипт в <head>: выставляет тему до первой отрисовки (AC-09).
// Сохранённая тема важнее системной; неизвестное значение и запрет хранилища игнорируются (AC-12, AC-13).
(() => {
  const THEMES = ['light', 'dark'];
  let saved = null;
  try {
    saved = window.localStorage.getItem('simplegram.theme');
  } catch (error) {
    console.warn('Theme preference is unavailable, using system theme.', error.name);
  }
  const systemTheme = window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.dataset.theme = THEMES.includes(saved) ? saved : systemTheme;
})();
