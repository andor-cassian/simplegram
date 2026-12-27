// Случайные значения и хеши входа на Web Crypto (NFR-58).

const RANDOM_BYTES = 32;
const SECRET_FORMAT = /^[A-Za-z0-9_-]{43}$/;

const encode = (text) => new TextEncoder().encode(text);

export function toBase64Url(bytes) {
  const binary = String.fromCharCode(...new Uint8Array(bytes));
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function fromBase64Url(text) {
  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

// 256 случайных бит: идентификатор сессии, state, nonce, проверочный код PKCE.
export const randomSecret = () => toBase64Url(crypto.getRandomValues(new Uint8Array(RANDOM_BYTES)));

export const isSecretFormat = (value) => SECRET_FORMAT.test(value ?? '');

export const sha256 = async (text) =>
  toBase64Url(await crypto.subtle.digest('SHA-256', encode(text)));

// Сравнение за одинаковое время: сравниваются хеши равной длины.
export async function isSameSecret(left, right) {
  const [a, b] = await Promise.all(
    [left, right].map((value) => crypto.subtle.digest('SHA-256', encode(value))),
  );
  return crypto.subtle.timingSafeEqual(a, b);
}
