// Страницы, которые зависят от сессии (FR-177, FR-187): без неё «/» — страница входа, админка — только
// админу. Сами файлы лежат в public/; no-store не даёт кнопке «Назад» показать чат после выхода.

import { logEvent } from '../../../../../platform/logger.js';
import { ROLE } from '../domain/account-rules.js';
import { userFromSession } from './access.js';

async function showPage(c, path, status = 200) {
  const page = await c.env.ASSETS.fetch(new URL(path, c.req.url));
  const response = new Response(page.body, { status, headers: page.headers });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

export async function showHome(c) {
  try {
    return await showPage(c, (await userFromSession(c)) ? '/' : '/login');
  } catch (error) {
    // Хранилище сессий не отвечает: страница входа вместо ошибки в формате JSON.
    logEvent('error', 'auth.session_failed', {
      requestId: c.get('requestId'),
      errorName: error?.name,
    });
    return showPage(c, '/login', 503);
  }
}

// Страница админки. Гость попадает на вход, обычный пользователь — в чат: оба по адресу «/».
export const showAdminPage = (path) => async (c) => {
  const user = await userFromSession(c);
  return user?.role === ROLE.admin ? showPage(c, path) : c.redirect('/');
};
