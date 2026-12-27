import { describe, expect, it } from 'vitest';
import { loginUrl } from './google-oidc.js';

const login = { redirectUri: 'https://site.example/auth', state: 's', nonce: 'n', verifier: 'v' };
const originFor = async (base) =>
  new URL(await loginUrl({ GOOGLE_CLIENT_ID: 'id', GOOGLE_LOCAL_URL: base }, login)).origin;

describe('Google address (TM-044)', () => {
  it('accepts the fake Google only on this computer', async () => {
    expect(await originFor('http://127.0.0.1:8788')).toBe('http://127.0.0.1:8788');
    expect(await originFor('http://localhost:8788')).toBe('http://localhost:8788');
  });

  it.each([
    undefined,
    '',
    'https://evil.example',
    'http://localhost.evil.example:80',
    'http://127.0.0.1:80@evil.example',
    'http://evil.example#http://localhost:1',
  ])('ignores %s', async (base) => {
    expect(await originFor(base)).toBe('https://accounts.google.com');
  });
});
