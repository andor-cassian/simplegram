import { env } from 'cloudflare:workers';
import { reset, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it } from 'vitest';
import { ANN, BOB, signIn } from '../../../../../tests/support/session.js';
import { Accounts } from './accounts-object.js';
import { accountsStub } from './accounts-store.js';

afterEach(reset);

const usersOf = (state) => state.storage.sql.exec('SELECT * FROM users ORDER BY sub').toArray();

describe('Accounts: идентификаторы записей', () => {
  it('записи без id получают разные id один раз, сессии и данные сохраняются', async () => {
    await signIn(ANN);
    await signIn(BOB);
    await runInDurableObject(accountsStub(env.ACCOUNTS), (_, state) => {
      // Таблица в том виде, в каком она была до docs/specs/user-chats.md.
      state.storage.sql.exec('DROP INDEX users_id');
      state.storage.sql.exec('ALTER TABLE users DROP COLUMN id');
      const before = usersOf(state);

      new Accounts(state, env);
      const migrated = usersOf(state);
      new Accounts(state, env);

      expect(migrated.map(({ id }) => id)).toEqual([
        expect.stringMatching(/^[0-9a-f]{32}$/),
        expect.stringMatching(/^[0-9a-f]{32}$/),
      ]);
      expect(migrated[0].id).not.toBe(migrated[1].id);
      expect(migrated).toMatchObject(before);
      expect(usersOf(state)).toEqual(migrated);
    });
  });

  it('повторный вход не меняет id', async () => {
    await signIn(ANN);
    const read = () =>
      runInDurableObject(accountsStub(env.ACCOUNTS), (_, state) => usersOf(state)[0].id);
    const first = await read();
    await signIn({ ...ANN, name: 'New Name' });
    expect(await read()).toBe(first);
  });
});
