// Шапка вошедшего пользователя: имя, выход и меню админа (FR-182, FR-188). Общая для чата и админки.

import { accountEn as texts } from '../i18n/account-en.js';
import { signOut } from './account-api.js';

const ADMIN_PAGES = [
  { href: '/admin', label: texts.settings },
  { href: '/admin/chats', label: texts.userChats },
  { href: '/admin/statistics', label: texts.statistics },
  { href: '/admin/documents', label: texts.manageDocuments },
];
const SVG = 'http://www.w3.org/2000/svg';
const GEAR =
  'M19.1 10.0L22.3 10.2L22.3 13.8L19.1 14.0L18.4 15.6L20.5 18.0L18.0 20.5L15.6 18.4L14.0 19.1L13.8 22.3L10.2 22.3L10.0 19.1L8.4 18.4L6.0 20.5L3.5 18.0L5.6 15.6L4.9 14.0L1.7 13.8L1.7 10.2L4.9 10.0L5.6 8.4L3.5 6.0L6.0 3.5L8.4 5.6L10.0 4.9L10.2 1.7L13.8 1.7L14.0 4.9L15.6 5.6L18.0 3.5L20.5 6.0L18.4 8.4Z';

const byId = (id) => document.getElementById(id);

function createIcon() {
  const icon = document.createElementNS(SVG, 'svg');
  icon.setAttribute('class', 'theme-toggle__icon');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const gear = document.createElementNS(SVG, 'path');
  gear.setAttribute('d', GEAR);
  const hole = document.createElementNS(SVG, 'circle');
  hole.setAttribute('cx', '12');
  hole.setAttribute('cy', '12');
  hole.setAttribute('r', '3.2');
  icon.append(gear, hole);
  return icon;
}

function createMenuList() {
  const list = document.createElement('ul');
  list.className = 'admin-menu__list';
  list.id = 'admin-menu';
  list.hidden = true;
  for (const { href, label } of ADMIN_PAGES) {
    const link = document.createElement('a');
    link.className = 'admin-menu__link';
    link.href = href;
    link.textContent = label;
    if (window.location.pathname === href) link.setAttribute('aria-current', 'page');
    const item = document.createElement('li');
    item.append(link);
    list.append(item);
  }
  return list;
}

// Кнопка с раскрывающимся списком ссылок: Enter и пробел открывают, Tab ведёт по пунктам, Esc закрывает
// и возвращает фокус на кнопку (A11Y-03).
function createAdminMenu() {
  const menu = document.createElement('nav');
  menu.className = 'admin-menu';
  menu.setAttribute('aria-label', texts.adminMenu);
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'theme-toggle';
  button.title = texts.adminMenu;
  button.setAttribute('aria-label', texts.adminMenu);
  button.setAttribute('aria-controls', 'admin-menu');
  button.append(createIcon());
  const list = createMenuList();
  const setOpen = (isOpen) => {
    list.hidden = !isOpen;
    button.setAttribute('aria-expanded', String(isOpen));
  };
  setOpen(false);
  button.addEventListener('click', () => setOpen(list.hidden));
  menu.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || list.hidden) return;
    setOpen(false);
    button.focus();
  });
  menu.addEventListener('focusout', ({ relatedTarget }) => {
    if (relatedTarget && !menu.contains(relatedTarget)) setOpen(false);
  });
  document.addEventListener('click', ({ target }) => {
    if (!menu.contains(target)) setOpen(false);
  });
  menu.append(button, list);
  return menu;
}

// Кнопка выхода работает и до ответа сервера о пользователе.
export function setupSignOut() {
  const button = byId('sign-out');
  button.textContent = texts.signOut;
  button.addEventListener('click', async () => {
    button.disabled = true;
    byId('account-status').textContent = '';
    if (await signOut()) {
      window.location.assign('/');
      return;
    }
    button.disabled = false;
    byId('account-status').textContent = texts.signOutFailed;
  });
}

export function showUser({ name, email, role }) {
  const label = name ?? email;
  byId('user-name').textContent = label;
  byId('user-name').title = label;
  const hasMenu = document.querySelector('.admin-menu') !== null;
  if (role === 'admin' && !hasMenu) byId('theme-toggle').after(createAdminMenu());
}
