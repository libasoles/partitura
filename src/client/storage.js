// Local persistence. Scores live in IndexedDB (large, structured, no 5 MB cap); settings live in localStorage
// The host selects immediate saves or a debounce; pagehide flushes pending edits.
// Legacy data and failed IndexedDB writes fall back to localStorage.
const DB_NAME = 'partitura';
const STORE = 'workspace';
const TABS_RECORD = 'tabs';
const LEGACY_TABS_KEY = 'scoreEditor.tabs.v1'; // where the scores lived before IndexedDB

let db = null;
let pending = null; // latest value waiting to be written
let writing = Promise.resolve();

function request(req) {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function open() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('indexedDB blocked'));
  });
}

function put(value) {
  const tx = db.transaction(STORE, 'readwrite');
  tx.objectStore(STORE).put(value, TABS_RECORD);
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

function readLegacy(sanitize = (one, divisions) => window.ScoreModel.sanitize(one, divisions)) {
  try {
    const tabs = JSON.parse(localStorage.getItem(LEGACY_TABS_KEY));
    if (tabs && Array.isArray(tabs.scores) && tabs.scores.length) return tabs;
    for (const [key, divisions] of [['scoreEditor.v2', undefined], ['scoreEditor.v1', 8]]) {
      const one = JSON.parse(localStorage.getItem(key));
      if (one) return { active: 0, scores: [sanitize(one, divisions)] };
    }
    return null;
  } catch (e) {
    return null;
  }
}

function fallback(value) {
  try { localStorage.setItem(LEGACY_TABS_KEY, JSON.stringify(value)); } catch (e) { /* Storage unavailable. */ }
}

// Feedback del autoguardado: el host aporta #saveStatus con los textos en data-saving / data-saved (y data-offline, que
// usa el guardado en la nube: remote-storage.js).
export function showStatus(state) {
  const el = document.getElementById('saveStatus');
  if (!el) return;
  el.dataset.state = state;
  el.textContent = el.dataset[state] || '';
}

function flush() {
  if (pending === null) return writing;
  const value = pending;
  pending = null;
  if (db) {
    const connection = db;
    try {
      writing = put(value).catch(() => {
        connection.close();
        if (db === connection) db = null;
        fallback(value);
      });
      writing = writing.then(() => { if (pending === null) showStatus('saved'); });
      return writing;
    } catch (e) {
      connection.close();
      db = null;
    }
  }
  fallback(value);
  if (pending === null) showStatus('saved');
  return writing;
}

// Resolves with the stored { active, scores } (unsanitized), or null when there is nothing saved yet.
export async function initStorage({ saveDelay = 300 } = {}) {
  let timer = 0;
  const flushPending = () => { clearTimeout(timer); return flush(); };
  let stored = null;
  try {
    db = await open();
    stored = await request(db.transaction(STORE).objectStore(STORE).get(TABS_RECORD));
    if (!stored) {
      const legacy = readLegacy();
      if (legacy) {
        await put(legacy);
        stored = legacy;
        try {
          [LEGACY_TABS_KEY, 'scoreEditor.v2', 'scoreEditor.v1'].forEach(key => localStorage.removeItem(key));
        } catch (e) { /* nothing to clean */ }
      }
    }
  } catch (e) {
    if (db) db.close();
    db = null; // IndexedDB unavailable (private mode, blocked): keep using localStorage
    stored = readLegacy();
  }
  window.addEventListener('pagehide', flushPending);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPending();
  });
  window.ScoreStore = {
    stored,
    flush: flushPending,
    save(value) {
      pending = value;
      showStatus('saving');
      clearTimeout(timer);
      if (saveDelay) timer = setTimeout(flush, saveDelay);
      else flush();
    },
  };
}

const LOCAL_KEYS = [LEGACY_TABS_KEY, 'scoreEditor.v2', 'scoreEditor.v1'];

// The scores saved in this browser ({ active, scores, folders } as stored, or null), without starting the autosave: the
// account sign-up (account-start.js) uploads them. Mirrors initStorage: IndexedDB first, then the localStorage keys.
export async function readLocalWorkspace() {
  let stored = null;
  let connection = null;
  try {
    connection = await open();
    stored = await request(connection.transaction(STORE).objectStore(STORE).get(TABS_RECORD));
  } catch (e) {
    stored = null;
  } finally {
    if (connection) connection.close();
  }
  if (!stored) {
    let sanitize;
    try {
      if (!window.ScoreModel && LOCAL_KEYS.slice(1).some((key) => localStorage.getItem(key))) {
        const { createScoreModel } = await import('./score-model.js');
        const M = createScoreModel();
        sanitize = (one, divisions) => M.sanitize(one, divisions);
      }
    } catch (e) { /* Storage unavailable. */ }
    stored = readLegacy(sanitize);
  }
  return stored && Array.isArray(stored.scores) ? stored : null;
}

// Deletes the scores saved in this browser (the IndexedDB record and the localStorage copies), nothing else: settings,
// demo tempos and the debugger keep their own keys.
export async function clearLocalWorkspace() {
  let connection = null;
  try {
    connection = await open();
    const tx = connection.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).delete(TABS_RECORD);
    await new Promise((resolve, reject) => {
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch (e) {
    /* IndexedDB unavailable: only the localStorage copies exist. */
  } finally {
    if (connection) connection.close();
  }
  try { LOCAL_KEYS.forEach((key) => localStorage.removeItem(key)); } catch (e) { /* nothing to clean */ }
}
