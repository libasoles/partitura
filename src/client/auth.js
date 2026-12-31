// Accounts (Better Auth in the Worker, worker/auth.ts) with plain fetch: the Better Auth client library would add weight
// for four calls. Loaded only when there is a session cookie or the account button is shown (main.js).

// `pa=1` is a readable cookie the Worker sets next to the HttpOnly session: it tells the page there is a session
// without asking the API, so anonymous visitors never call it.
export const hasSessionCookie = () => /(?:^|;\s*)pa=1(?:;|$)/.test(document.cookie);

// The id of the signed-in user, so the cloud store can open its cached copy offline (when /api/me cannot answer).
export const ACCOUNT_KEY = 'partitura.account';

export function clearSessionCookie() {
  document.cookie = `pa=; Max-Age=0; Path=/; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
}

const json = { 'Content-Type': 'application/json' };

// An error with the server's code (`rate_limited`, `email_send_failed`, `google_unavailable`…) or `network`.
async function failure(response) {
  let code = 'unknown';
  try { code = (await response.json()).error || code; } catch (e) { /* not JSON */ }
  const error = new Error(code);
  error.code = code;
  error.status = response.status;
  return error;
}

function networkError() {
  const error = new Error('network');
  error.code = 'network';
  return error;
}

async function post(path, body) {
  let response;
  try {
    response = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: json, body: JSON.stringify(body) });
  } catch (e) {
    throw networkError();
  }
  if (!response.ok) throw await failure(response);
  try { return await response.json(); } catch (e) { return {}; }
}

let me = null;

// { user: { id, email, name, image }, migrated } or null (no session: the Worker also clears `pa`). Asked once per page.
export function currentUser() {
  if (!me) {
    me = fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' })
      .then(async (response) => {
        if (response.status === 401) return null;
        if (!response.ok) throw await failure(response);
        const data = await response.json();
        return data && data.user ? data : null;
      })
      .catch((error) => {
        me = null; // offline: the next call asks again
        throw error.code ? error : networkError();
      });
  }
  return me;
}

// `loginOnly` (phones): an existing account signs in, none is created (the Worker enforces it).
export async function signInGoogle(callbackURL, errorCallbackURL = callbackURL, { loginOnly = false } = {}) {
  const data = await post('/api/auth/sign-in/social', { provider: 'google', callbackURL, errorCallbackURL, loginOnly });
  if (!data || !data.url) throw Object.assign(new Error('unknown'), { code: 'unknown' });
  location.assign(data.url);
}

export function sendMagicLink(email, lang, callbackURL, errorCallbackURL = callbackURL, { loginOnly = false } = {}) {
  return post('/api/auth/sign-in/magic-link', { email, callbackURL, errorCallbackURL, metadata: { lang, loginOnly } });
}

export async function signOut() {
  try {
    await post('/api/auth/sign-out', {});
  } finally {
    clearSessionCookie();
  }
}

// What this browser keeps for the user: the outbox and the cached copy (remote-storage.js), and the remembered id.
export async function forgetAccount(userId) {
  try { localStorage.removeItem(ACCOUNT_KEY); } catch (e) { /* storage unavailable */ }
  if (!userId) return;
  const { forgetUser } = await import('./remote-storage.js');
  await forgetUser(userId);
}

// What the account page shows: { scores, recent, folders }, or null without a session.
export async function accountStats() {
  let response;
  try {
    response = await fetch('/api/stats', { credentials: 'same-origin', cache: 'no-store' });
  } catch (e) {
    throw networkError();
  }
  if (response.status === 401) return null;
  if (!response.ok) throw await failure(response);
  return response.json();
}

export async function deleteAccount() {
  let response;
  try {
    response = await fetch('/api/account', { method: 'DELETE', credentials: 'same-origin' });
  } catch (e) {
    throw networkError();
  }
  if (!response.ok) throw await failure(response);
  clearSessionCookie();
}
