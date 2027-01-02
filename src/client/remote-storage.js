// Cloud store for a signed-in user: the same `window.ScoreStore` the editor uses with the local store (storage.js),
// `{ stored, save, flush }`, plus `remote: true` and `pending()`. The diff, the outbox and the retries live in
// remote-sync.js; this file adds the network, IndexedDB and the page events.
//
// IndexedDB `partitura-sync` (apart from the anonymous `partitura`, which a signed-in session never reads or writes),
// store `kv`, three records per user: `outbox:<userId>` (operations not confirmed yet), `cache:<userId>` (the last
// workspace this browser saved, so the editor can still open without a connection) and `held:<userId>` (scores the
// server refused, uid -> { data, updated, error }: they exist only here; see remote-sync.js and the notice below).
import { applyOutbox, createSync, heldOps } from './remote-sync.js';
import { isUnsettled, showSaved, showStatus } from './storage.js';

const DB_NAME = 'partitura-sync';
const STORE = 'kv';
const KEEPALIVE_LIMIT = 64 * 1024; // what browsers allow in flight with keepalive

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('indexedDB blocked'));
  });
}

function kv(db) {
  const run = (mode, fn) => new Promise((resolve, reject) => {
    if (!db) return resolve(undefined);
    let result;
    try {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      req.onsuccess = () => { result = req.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    } catch (e) {
      reject(e);
    }
  });
  return {
    get: (key) => run('readonly', (store) => store.get(key)).catch(() => undefined),
    set: (key, value) => run('readwrite', (store) => store.put(value, key)).catch(() => undefined),
    del: (key) => run('readwrite', (store) => store.delete(key)).catch(() => undefined),
  };
}

// One operation as a fetch request (path and init).
function requestOf(op, keepalive = false) {
  const base = { credentials: 'same-origin', keepalive, headers: { 'Content-Type': 'application/json' } };
  if (op.type === 'put') return [`/api/scores/${encodeURIComponent(op.uid)}`, { ...base, method: 'PUT', body: JSON.stringify({ data: op.data, updated: op.updated }) }];
  if (op.type === 'delete') return [`/api/scores/${encodeURIComponent(op.uid)}?updated=${op.updated}`, { ...base, method: 'DELETE' }];
  return ['/api/workspace', { ...base, method: 'PUT', body: JSON.stringify(op.body) }];
}

async function fetchWorkspace() {
  try {
    const response = await fetch('/api/workspace', { credentials: 'same-origin', cache: 'no-store' });
    if (!response.ok) return null;
    const data = await response.json();
    return data && Array.isArray(data.scores) ? data : null;
  } catch (e) {
    return null;
  }
}

// Deletes what this browser keeps for a user (on sign-out or account deletion).
export async function forgetUser(userId) {
  let db = null;
  try { db = await openDb(); } catch (e) { return; }
  const store = kv(db);
  await store.del(`outbox:${userId}`);
  await store.del(`cache:${userId}`);
  await store.del(`held:${userId}`);
  db.close();
}

// Adds scores to a user's held record (the sign-up migration, for the scores the server rejected). Resolves true only
// when the write is confirmed: the anonymous copy is deleted after that, never before.
export async function holdScores(userId, entries) {
  let db = null;
  try { db = await openDb(); } catch (e) { return false; }
  try {
    const key = `held:${userId}`;
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      const objects = tx.objectStore(STORE);
      const get = objects.get(key);
      get.onsuccess = () => objects.put(Object.assign({}, get.result || {}, entries), key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
      tx.onabort = () => resolve(false);
    });
  } catch (e) {
    return false;
  } finally {
    db.close();
  }
}

// Persistent notice while some score is held: bottom right, on top of the corner stack (it moves no indicator). Not dismissable (it goes away
// when the server takes the score or the person deletes it). The icon sits first, always in the same slot.
const CLOUD_OFF = '<svg class="lucide" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 2 20 20"/><path d="M5.782 5.782A7 7 0 0 0 9 19h8.5a4.5 4.5 0 0 0 1.307-.193"/><path d="M21.532 16.5A4.5 4.5 0 0 0 17.5 10h-1.79A7.008 7.008 0 0 0 10 5.07"/></svg>';

function showHeld(list) {
  const status = document.getElementById('saveStatus');
  let box = document.getElementById('saveHeld');
  if (!list.length) {
    if (box) box.hidden = true;
    return;
  }
  let t = {};
  try { t = JSON.parse(status && status.dataset.held) || {}; } catch (e) { /* no strings: nothing to show */ }
  if (!t.title) return;
  if (!box) {
    box = document.createElement('div');
    box.id = 'saveHeld';
    box.className = 'autosave-held';
    box.setAttribute('role', 'alert');
    box.innerHTML = CLOUD_OFF + '<div><strong></strong><ul></ul></div>';
    (status ? status.parentNode : document.body).prepend(box);
  }
  box.querySelector('strong').textContent = t.title;
  const items = box.querySelector('ul');
  items.textContent = '';
  for (const one of list) {
    const li = document.createElement('li');
    li.textContent = (t[one.error] || t.invalid).replace('{title}', one.title.trim() || t.untitled);
    items.append(li);
  }
  box.hidden = false;
}

export async function initRemoteStorage({ user, saveDelay = 300 }) {
  let db = null;
  try { db = await openDb(); } catch (e) { db = null; }
  const store = kv(db);
  const outboxKey = `outbox:${user.id}`;
  const cacheKey = `cache:${user.id}`;
  const heldKey = `held:${user.id}`;
  const [ops, cloud, kept] = await Promise.all([store.get(outboxKey), fetchWorkspace(), store.get(heldKey)]);
  const queued = Array.isArray(ops) ? ops : [];
  const held = kept && typeof kept === 'object' ? kept : {};
  // Without a connection the editor opens this user's last saved copy; never the anonymous local scores. The held
  // scores (only in this browser) go on top, and the outbox (newer still) on top of them.
  const base = cloud || (await store.get(cacheKey)) || null;
  const workspace = applyOutbox(base, [...heldOps(held), ...queued]);

  const sync = createSync({
    request: async (op) => {
      const [path, init] = requestOf(op);
      return (await fetch(path, init)).status;
    },
    persist: (queue) => store.set(outboxKey, queue),
    persistHeld: (value) => (Object.keys(value).length ? store.set(heldKey, value) : store.del(heldKey)),
    onHeld: showHeld,
    // The core also reports the quiet saves (tab moves): those only speak if something was already on screen.
    status: (state) => {
      if (state === 'saved') showSaved();
      else if (state === 'offline' || isUnsettled()) showStatus(state);
    },
    // The session ended (signed out in another tab, expired): the page reloads into the local store; the outbox stays
    // for the next sign-in of the same user.
    onUnauthorized: () => location.reload(),
  });
  sync.start(workspace, queued, held);

  let pending = null;
  let timer = 0;
  const commit = () => {
    clearTimeout(timer);
    if (pending === null) return sync.drain();
    const value = pending;
    pending = null;
    store.set(cacheKey, { active: value.active, scores: value.scores, folders: value.folders });
    return sync.save(value);
  };

  // The outbox is already in IndexedDB; small requests also try to leave with keepalive (the next load resends anyway).
  const leaving = () => {
    commit();
    let budget = KEEPALIVE_LIMIT;
    for (const op of sync.ops()) {
      const [path, init] = requestOf(op, true);
      const size = init.body ? init.body.length : 0;
      if (size + 512 > budget) continue;
      budget -= size + 512;
      try { fetch(path, init).catch(() => {}); } catch (e) { /* the page is going away */ }
    }
  };
  window.addEventListener('pagehide', leaving);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') commit();
    else sync.resume();
  });
  window.addEventListener('online', () => sync.resume());
  if (sync.pending()) {
    showStatus('saving');
    sync.drain();
  }

  window.ScoreStore = {
    remote: true,
    user,
    stored: workspace.scores.length ? workspace : null,
    save(value, { quiet = false } = {}) {
      pending = value;
      if (!quiet) showStatus('saving');
      clearTimeout(timer);
      if (saveDelay) timer = setTimeout(commit, saveDelay);
      else commit();
    },
    flush: commit,
    // Changes not in the cloud yet, the held scores included (signing out would lose them).
    pending: () => sync.pending() + sync.held().length + (pending === null ? 0 : 1),
    held: () => sync.held(),
    stop: () => sync.stop(),
  };
  return window.ScoreStore;
}
