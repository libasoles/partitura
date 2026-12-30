// Cloud store for a signed-in user: the same `window.ScoreStore` the editor uses with the local store (storage.js),
// `{ stored, save, flush }`, plus `remote: true` and `pending()`. The diff, the outbox and the retries live in
// remote-sync.js; this file adds the network, IndexedDB and the page events.
//
// IndexedDB `partitura-sync` (apart from the anonymous `partitura`, which a signed-in session never reads or writes),
// store `kv`, one pair of records per user: `outbox:<userId>` (operations not confirmed yet) and `cache:<userId>` (the
// last workspace this browser saved, so the editor can still open without a connection).
import { applyOutbox, createSync } from './remote-sync.js';
import { showStatus } from './storage.js';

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
  db.close();
}

export async function initRemoteStorage({ user, saveDelay = 300 }) {
  let db = null;
  try { db = await openDb(); } catch (e) { db = null; }
  const store = kv(db);
  const outboxKey = `outbox:${user.id}`;
  const cacheKey = `cache:${user.id}`;
  const [ops, cloud] = await Promise.all([store.get(outboxKey), fetchWorkspace()]);
  const queued = Array.isArray(ops) ? ops : [];
  // Without a connection the editor opens this user's last saved copy; never the anonymous local scores.
  const base = cloud || (await store.get(cacheKey)) || null;
  const workspace = applyOutbox(base, queued);

  const sync = createSync({
    request: async (op) => {
      const [path, init] = requestOf(op);
      return (await fetch(path, init)).status;
    },
    persist: (queue) => store.set(outboxKey, queue),
    status: showStatus,
    // The session ended (signed out in another tab, expired): the page reloads into the local store; the outbox stays
    // for the next sign-in of the same user.
    onUnauthorized: () => location.reload(),
  });
  sync.start(workspace, queued);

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
  if (queued.length) {
    showStatus('saving');
    sync.drain();
  }

  window.ScoreStore = {
    remote: true,
    user,
    stored: workspace.scores.length ? workspace : null,
    save(value) {
      pending = value;
      showStatus('saving');
      clearTimeout(timer);
      if (saveDelay) timer = setTimeout(commit, saveDelay);
      else commit();
    },
    flush: commit,
    pending: () => sync.pending() + (pending === null ? 0 : 1),
    stop: () => sync.stop(),
  };
  return window.ScoreStore;
}
