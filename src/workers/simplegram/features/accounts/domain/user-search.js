// Поиск и страницы списка пользователей (docs/specs/user-chats.md, FR-195, FR-196). Без HTTP и хранилища.

export const USERS_PER_PAGE = 50;

// SQLite сравнивает без учёта регистра только латиницу, а имена бывают любые: сравнение здесь.
export function matchesQuery({ name, email }, query) {
  if (!query) return true;
  const needle = query.toLowerCase();
  return [name ?? '', email].some((text) => text.toLowerCase().includes(needle));
}

// Место в списке — время входа и идентификатор: новые входы не сдвигают уже показанное (AC-216).
export const cursorOf = ({ id, lastLoginAt }) => `${lastLoginAt}.${id}`;

export function parseCursor(cursor) {
  if (!cursor) return null;
  const [lastLoginAt, id] = cursor.split('.');
  return { lastLoginAt: Number(lastLoginAt), id };
}
