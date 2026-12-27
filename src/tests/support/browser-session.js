// Вход перед тестами в браузере (не тест): сессии админа и пользователя сохраняются в .auth/, тесты
// открывают страницы уже вошедшими. Сам вход проверяет google-login.spec.js.

import { mkdirSync, writeFileSync } from 'node:fs';
import { signInLocally } from '../../../scripts/fake-google.js';

export const sessionFile = (user) => `.auth/${user}.json`;

const storageState = (session, base) => ({
  cookies: [
    {
      name: session.slice(0, session.indexOf('=')),
      value: session.slice(session.indexOf('=') + 1),
      domain: new URL(base).hostname,
      path: '/',
      expires: -1,
      httpOnly: true,
      secure: true,
      sameSite: 'Lax',
    },
  ],
  origins: [],
});

export default async function signInBeforeTests(config) {
  const { baseURL } = config.projects[0].use;
  mkdirSync('.auth', { recursive: true });
  for (const user of ['admin', 'ann']) {
    const session = await signInLocally(baseURL, user);
    writeFileSync(sessionFile(user), JSON.stringify(storageState(session, baseURL)));
  }
}
