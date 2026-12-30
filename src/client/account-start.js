// Before the editor starts with a session (`pa=1`, main.js): who is signed in, the one-time upload of this browser's
// scores at sign-up, and the cloud store. Returns the user, or null to go on with the local store.
import { ACCOUNT_KEY, currentUser } from './auth.js';
import { clearLocalWorkspace, readLocalWorkspace } from './storage.js';
import { withUids } from './remote-sync.js';
import { initRemoteStorage } from './remote-storage.js';

const track = (name, params) => {
  try { if (window.gtag) window.gtag('event', name, params); } catch (e) { /* analytics must not break the editor */ }
};

// The account is new (`migrated: false`): everything saved in this browser goes up once (the server allows it once per
// account and answers 409 after that). The local copy is deleted only when the server confirms every score; if the
// upload fails it stays, and the next load tries again while the account is still not migrated.
async function migrate() {
  const local = await readLocalWorkspace();
  const all = (local && local.scores) || [];
  const activeDoc = all[Math.max(0, local ? local.active | 0 : 0)];
  const scores = withUids(all);
  const active = Math.max(0, scores.indexOf(activeDoc));
  // Under the spinner (main.js), say what the wait is for when there is something to move.
  const stage = document.getElementById('scoreStage');
  if (scores.length && stage?.dataset.migrating) stage.dataset.loadingLabel = stage.dataset.migrating;
  try {
    return await upload(scores, active, local);
  } finally {
    if (stage) delete stage.dataset.loadingLabel;
  }
}

async function upload(scores, active, local) {
  let response;
  try {
    response = await fetch('/api/migrate', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ active, scores, folders: (local && local.folders) || [] }),
    });
  } catch (e) {
    return false;
  }
  if (response.status === 409) return false; // already migrated (another tab): the local copy is not touched
  if (!response.ok) return false;
  let uids = [];
  try { uids = (await response.json()).uids || []; } catch (e) { return false; }
  const confirmed = new Set(uids);
  if (!scores.every((one) => confirmed.has(one.uid))) return false;
  await clearLocalWorkspace();
  track('account_migrate', { count: scores.length });
  return true;
}

// `fromSignIn`: the page is the landing of a sign-in (Google or the email link; main.js reads and strips `?auth=1`).
export async function connectAccount({ saveDelay, fromSignIn = false } = {}) {
  let me = null;
  try {
    me = await currentUser();
  } catch (e) {
    // Offline or the API failed: with the session cookie still there, the cloud store opens its cached copy.
    me = null;
  }
  if (!me) {
    if (!/(?:^|;\s*)pa=1(?:;|$)/.test(document.cookie)) return null; // 401: the Worker cleared `pa`; local store
    let cachedId = null;
    try { cachedId = localStorage.getItem(ACCOUNT_KEY); } catch (e) { /* storage unavailable */ }
    if (!cachedId) return null;
    const user = { id: cachedId, offline: true };
    await initRemoteStorage({ user, saveDelay });
    return user;
  }
  try { localStorage.setItem(ACCOUNT_KEY, me.user.id); } catch (e) { /* storage unavailable */ }
  if (!me.migrated) {
    const done = await migrate();
    if (done) {
      me.migrated = true;
      track('account_signup');
    }
  } else if (fromSignIn) {
    track('account_login');
  }
  await initRemoteStorage({ user: me.user, saveDelay });
  return me.user;
}
