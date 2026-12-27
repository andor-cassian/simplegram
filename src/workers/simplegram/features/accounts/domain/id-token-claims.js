// Проверка содержимого ID token (FR-178, FR-179, FR-180). Подпись проверяет адаптер google-oidc.js.

const ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
// Расхождение часов с Google.
const CLOCK_SKEW_S = 60;
const MAX_NAME_LENGTH = 200;

const isText = (value) => typeof value === 'string' && value.length > 0;

function profileOf({ sub, email, name }) {
  const trimmed = isText(name) ? name.trim().slice(0, MAX_NAME_LENGTH) : '';
  return { sub, email, name: trimmed || null };
}

// { profile: { sub, email, name | null } } или { reason } — почему токен не принят.
export function readProfile(claims, { clientId, nonce, now }) {
  const checks = [
    ['issuer', ISSUERS.includes(claims.iss)],
    ['audience', claims.aud === clientId],
    ['expired', Number.isFinite(claims.exp) && claims.exp + CLOCK_SKEW_S > now / 1000],
    ['nonce', isText(nonce) && claims.nonce === nonce],
    ['subject', isText(claims.sub)],
    ['email', isText(claims.email) && claims.email_verified === true],
  ];
  const failed = checks.find(([, passed]) => !passed);
  return failed ? { reason: failed[0] } : { profile: profileOf(claims) };
}
