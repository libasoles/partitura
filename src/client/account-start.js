// Before the editor starts with a session (`pa=1`, main.js): who is signed in, the one-time upload of this browser's
// scores at sign-up, and the cloud store. Returns the user, or null to go on with the local store.
import { ACCOUNT_KEY, currentUser } from './auth.js';
import { readLocalWorkspace, removeLocalScores } from './storage.js';
import { withUids } from './remote-sync.js';
import { holdScores, initRemoteStorage } from './remote-storage.js';

const track = (name, params) => {
  try { if (window.gtag) window.gtag('event', name, params); } catch (e) { /* analytics must not break the editor */ }
};

// Sign-up: everything saved in this browser goes to the new account (the server marks the account as migrated once and
// answers 409 after that, so a second browser or tab never imports twice).
//
// - The upload is split in batches of ~4 MB: the first goes to `POST /api/migrate` (creates the migration row, the
//   folders and the whole tab order), the rest to `POST /api/scores`. Each score is validated on its own: the answer
//   is `{ uids, rejected }`.
// - Rejected scores (and those already too large to send) go to the user's held record (remote-storage.js): the
//   signed-in editor shows them with a notice and keeps trying. Each one leaves the anonymous store only after that
//   write is confirmed.
// - Deletion is compare-and-delete (removeLocalScores): only scores whose stored JSON is still what was uploaded. What
//   another anonymous tab saved meanwhile stays, and the next round (up to 3, then on the next load) uploads it.
// - `partitura.migrating` (localStorage) = the user id while this browser has an unfinished sign-up upload: the next
//   load goes on with `POST /api/scores` even though the account already counts as migrated (e.g. the answer of the
//   first batch was lost, or a batch failed).
// Nothing is deleted unless the server (or the held write) confirmed it.
const MARK = 'partitura.migrating';
const BATCH_BYTES = 4 * 1024 * 1024;
const BATCH_SCORES = 200;
const MAX_SCORE_BYTES = 1024 * 1024; // the server's limit per score (worker/scores.ts)
const ROUNDS = 3;

const sizeOf = (text) => new TextEncoder().encode(text).length;
const reasonOf = (error) => (error === 'score_too_large' ? 'too_large' : error === 'too_many_scores' ? 'too_many' : 'invalid');
const mark = (value) => {
  try {
    if (value) localStorage.setItem(MARK, value);
    else localStorage.removeItem(MARK);
  } catch (e) { /* storage unavailable */ }
};
const marked = () => {
  try { return localStorage.getItem(MARK); } catch (e) { return null; }
};

async function post(path, body) {
  try {
    const response = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) return { status: response.status };
    const data = await response.json();
    return { status: response.status, uids: Array.isArray(data.uids) ? data.uids : [], rejected: Array.isArray(data.rejected) ? data.rejected : [] };
  } catch (e) {
    return { status: 0 };
  }
}

function batches(list) {
  const out = [];
  let batch = [];
  let bytes = 0;
  for (const one of list) {
    if (batch.length && (batch.length >= BATCH_SCORES || bytes + one.bytes > BATCH_BYTES)) {
      out.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(one);
    bytes += one.bytes;
  }
  if (batch.length) out.push(batch);
  return out;
}

// One pass over the local store. Returns { migrated, moved, rest } (`rest`: something could not be moved now).
async function moveOnce(user, first) {
  const local = await readLocalWorkspace();
  const all = ((local && local.scores) || []).filter((one) => one && one.demo !== true);
  const folders = (local && local.folders) || [];
  if (!all.length) {
    if (!first) return { migrated: false, moved: 0, rest: false };
    const res = await post('/api/migrate', { active: 0, scores: [], folders });
    return { migrated: res.status === 200, moved: 0, rest: res.status !== 200 && res.status !== 409, conflict: res.status === 409 };
  }
  // The stored text of each score, before withUids gives a uid to the ones without it (compare-and-delete uses it).
  const texts = new Map(all.map((one) => [one, JSON.stringify(one)]));
  const activeDoc = local.scores[Math.max(0, local.active | 0)];
  const scores = withUids(all);
  const entries = scores.map((one) => {
    const text = JSON.stringify(one);
    return { one, bytes: sizeOf(text) };
  });
  const held = {};
  const confirmed = [];
  const hold = (one, error) => {
    held[one.uid] = { data: JSON.parse(JSON.stringify(one)), updated: Number.isSafeInteger(one.updated) ? one.updated : Date.now(), error: reasonOf(error) };
  };
  // Too large to send at all: straight to held (the server would refuse it, and it could exceed a request).
  for (const entry of entries) if (entry.bytes > MAX_SCORE_BYTES) hold(entry.one, 'score_too_large');
  const sendable = entries.filter((entry) => entry.bytes <= MAX_SCORE_BYTES);
  // The active score goes in the first batch.
  sendable.sort((a, b) => (b.one === activeDoc) - (a.one === activeDoc));
  let migrated = false;
  let rest = false;
  const groups = batches(sendable);
  if (first && !groups.length) groups.push([]);
  for (const [i, group] of groups.entries()) {
    const list = group.map((entry) => entry.one);
    let res;
    if (first && i === 0) {
      mark(user.id);
      res = await post('/api/migrate', { activeUid: activeDoc && activeDoc.uid, order: scores.map((one) => one.uid), folders, scores: list });
      if (res.status === 409) {
        // Another tab or browser already did the sign-up upload: this browser's scores are not touched.
        mark(null);
        return { migrated: false, moved: 0, rest: false, conflict: true };
      }
      if (res.status !== 200) return { migrated: false, moved: 0, rest: true };
      migrated = true;
    } else {
      res = await post('/api/scores', { scores: list });
      if (res.status !== 200) {
        rest = true;
        break;
      }
    }
    const byUid = new Map(list.map((one) => [one.uid, one]));
    for (const uid of res.uids) if (byUid.has(uid)) confirmed.push(byUid.get(uid));
    for (const { uid, error } of res.rejected) if (byUid.has(uid)) hold(byUid.get(uid), error);
  }
  if (Object.keys(held).length) {
    if (await holdScores(user.id, held)) confirmed.push(...scores.filter((one) => held[one.uid]));
    else rest = true;
  }
  const everything = confirmed.length === scores.length;
  // The old single-score keys go when they were not the source (IndexedDB or the tabs record shadowed them: stale,
  // the editor never reads them) or when all of them is safe.
  await removeLocalScores(confirmed.map((one) => texts.get(one)), { legacy: !local.legacy || everything });
  return { migrated, moved: confirmed.length, rest: rest || !everything };
}

// Moves this browser's scores to the account: the first time (`first`, the account is not migrated yet) or to finish an
// earlier sign-up upload. Returns true when this call migrated the account.
async function moveLocal(user, first) {
  let migrated = false;
  let moved = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const result = await moveOnce(user, first && !migrated);
    if (result.conflict) return false;
    migrated = migrated || result.migrated;
    moved += result.moved;
    if (first && !migrated) return false; // the upload failed: everything stays, the next load tries again
    const left = await readLocalWorkspace();
    if (!left || !left.scores.some((one) => one && one.demo !== true)) {
      mark(null);
      break;
    }
    if (result.rest && !result.moved) break; // no progress (offline, held write failed): next load
  }
  if (migrated) track('account_migrate', { count: moved });
  return migrated;
}

async function migrate(user, first) {
  // Under the spinner (main.js), say what the wait is for when there is something to move.
  const stage = document.getElementById('scoreStage');
  const local = await readLocalWorkspace();
  if (local && local.scores.length && stage?.dataset.migrating) stage.dataset.loadingLabel = stage.dataset.migrating;
  try {
    return await moveLocal(user, first);
  } finally {
    if (stage) delete stage.dataset.loadingLabel;
  }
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
    if (await migrate(me.user, true)) {
      me.migrated = true;
      track('account_signup');
    }
  } else {
    if (marked() === me.user.id) await migrate(me.user, false); // finish an earlier sign-up upload of this browser
    if (fromSignIn) track('account_login');
  }
  await initRemoteStorage({ user: me.user, saveDelay });
  return me.user;
}
