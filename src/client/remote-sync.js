// Core of the cloud store (remote-storage.js), without IndexedDB, DOM or a real network so it can be tested with node.
// Everything it touches comes in `deps`: `request(op)` sends one operation and resolves with its HTTP status (it rejects
// on a network failure), `persist(ops)` writes the outbox, `status(state)` shows saving / saved / offline, `random` and
// `now` drive the jitter and the tombstones.
//
// Held scores: a PUT the server refuses for good (400 invalid, 403 too many scores, 413 too large) is not dropped. The
// score is kept in this browser (`held`, uid -> { data, updated, error }, written with `persistHeld`) and layered over
// the cloud copy on every load, so the person keeps seeing and editing their version; `onHeld(list)` shows the notice.
// Each later edit of that score is sent again, a 2xx (or a 409: the cloud has something newer) releases it, and on each
// load every held score is sent once more (e.g. after deleting others under the 1000 cap), except a too large one. A refused DELETE or
// workspace operation loses nothing and is still dropped (with a warning).
//
// The editor hands over its whole workspace on every save ({ active, scores, folders }, score-editor.js save()). The
// sync compares it with the previous one and queues only what changed: a PUT per changed score, a DELETE per removed one
// and a PUT of the workspace (active score, folders, tab order). The queue (outbox) is persisted before anything is sent
// and one operation per score uid is kept (a newer one replaces the queued one).

export const RETRY_DELAYS = [1000, 2000, 4000, 8000, 16000];
export const UID = /^[\w-]{4,32}$/;
export const newUid = () => Math.random().toString(36).slice(2, 10).padEnd(8, '0');

// What makes a score "changed" without serializing it: the editor stamps `updated` on the score it edits; closing a
// tab, moving it to a folder or a title typed elsewhere change these fields without a new stamp.
export const fingerprint = (one) => [one.updated || 0, one.closed === true ? 1 : 0, one.folder || '', one.title || ''].join('\u0001');

// Why the server refused a score, for the notice.
export const heldReason = (code) => (code === 413 ? 'too_large' : code === 403 ? 'too_many' : 'invalid');

// Held scores as PUT operations: layered under the outbox (a queued edit of the same score is newer).
export const heldOps = (held) => Object.entries(held || {}).map(([uid, one]) => ({ type: 'put', uid, data: one.data, updated: one.updated }));

const keyOf = (op) => (op.type === 'workspace' ? 'workspace' : `score:${op.uid}`);

// Every score sent to the cloud needs its own uid (same format as syncUrl in score-editor.js). Mutates the editor's
// objects, so the uid stays with the score. Demos are never stored.
export function withUids(scores) {
  const seen = new Set();
  return scores.filter((one) => one && one.demo !== true).map((one) => {
    if (typeof one.uid !== 'string' || !UID.test(one.uid) || seen.has(one.uid)) one.uid = newUid();
    seen.add(one.uid);
    return one;
  });
}

function workspaceBody(value, scores) {
  const index = Math.min(Math.max(value.active | 0, 0), scores.length - 1);
  return { activeUid: scores.length ? scores[index].uid : null, folders: Array.isArray(value.folders) ? value.folders : [], order: scores.map((one) => one.uid) };
}

// The workspace the editor should open: the cloud copy with the queued (newer) operations applied on top.
export function applyOutbox(base, ops) {
  const scores = base && Array.isArray(base.scores) ? base.scores.slice() : [];
  let activeUid = scores.length ? scores[Math.min(Math.max(base.active | 0, 0), scores.length - 1)].uid : null;
  let folders = base && Array.isArray(base.folders) ? base.folders : [];
  let order = null;
  for (const op of ops) {
    const at = scores.findIndex((one) => one.uid === op.uid);
    if (op.type === 'put') {
      const one = Object.assign({}, op.data, { uid: op.uid, updated: op.updated });
      if (at >= 0) scores[at] = one; else scores.push(one);
    } else if (op.type === 'delete') {
      if (at >= 0) scores.splice(at, 1);
    } else if (op.type === 'workspace') {
      activeUid = op.body.activeUid;
      folders = op.body.folders;
      order = op.body.order;
    }
  }
  if (order) {
    const rank = new Map(order.map((uid, i) => [uid, i]));
    scores.sort((a, b) => (rank.has(a.uid) ? rank.get(a.uid) : order.length) - (rank.has(b.uid) ? rank.get(b.uid) : order.length));
  }
  const active = Math.max(0, scores.findIndex((one) => one.uid === activeUid));
  return { active, scores, folders };
}

export function createSync({ request, persist = async () => {}, persistHeld = async () => {}, onHeld = () => {}, status = () => {}, random = Math.random, now = Date.now, onUnauthorized = () => {} }) {
  let queue = [];
  let held = {};
  let last = null; // uid -> fingerprint of the previous save
  let lastWorkspace = '';
  let draining = null;
  let failures = 0;
  let retryTimer = 0;
  let gaveUp = false;
  let stopped = false;

  const heldList = () => Object.entries(held).map(([uid, one]) => ({ uid, title: one.data && typeof one.data.title === 'string' ? one.data.title : '', error: one.error }));
  const heldChanged = () => {
    onHeld(heldList());
    return persistHeld({ ...held });
  };

  // Starts from what the editor will open (the cloud plus the held scores plus the outbox), so an untouched score is
  // never sent again. Each held score without a queued edit is sent once more.
  function start(workspace, ops = [], kept = {}) {
    queue = ops.slice();
    held = { ...(kept || {}) };
    // Too large stays too large until the person edits it (and an edit is sent anyway).
    for (const op of heldOps(held)) if (held[op.uid].error !== 'too_large' && !queue.some((one) => keyOf(one) === keyOf(op))) queue.unshift(op);
    if (Object.keys(held).length) onHeld(heldList());
    const scores = workspace && Array.isArray(workspace.scores) ? workspace.scores : [];
    last = new Map(scores.map((one) => [one.uid, fingerprint(one)]));
    lastWorkspace = workspace && scores.length ? JSON.stringify(workspaceBody(workspace, scores)) : '';
  }

  function enqueue(op) {
    const key = keyOf(op);
    queue = queue.filter((one) => keyOf(one) !== key);
    queue.push(op);
  }

  // Diff of one editor save against the previous one. Returns the number of queued operations.
  function commit(value) {
    if (!last) start(null);
    const scores = withUids(value && Array.isArray(value.scores) ? value.scores : []);
    const next = new Map();
    const before = queue.length;
    let changed = false;
    for (const one of scores) {
      const print = fingerprint(one);
      next.set(one.uid, print);
      if (last.get(one.uid) === print) continue;
      const data = JSON.parse(JSON.stringify(one));
      enqueue({ type: 'put', uid: one.uid, data, updated: Number.isSafeInteger(one.updated) ? one.updated : now() });
      changed = true;
    }
    for (const uid of last.keys()) {
      if (next.has(uid)) continue;
      enqueue({ type: 'delete', uid, updated: now() });
      // Deleting a held score is the person's decision: nothing to keep any more.
      if (held[uid]) {
        delete held[uid];
        heldChanged();
      }
      changed = true;
    }
    const body = workspaceBody(value || {}, scores);
    const text = JSON.stringify(body);
    if (text !== lastWorkspace) {
      enqueue({ type: 'workspace', body });
      changed = true;
    }
    // Scores go first: the workspace names them.
    queue.sort((a, b) => (a.type === 'workspace') - (b.type === 'workspace'));
    last = next;
    lastWorkspace = text;
    return changed ? Math.max(queue.length - before, 1) : 0;
  }

  // What an HTTP status means for the queued operation.
  function outcome(code) {
    if (code >= 200 && code < 300) return 'done';
    if (code === 409) return 'done'; // stale: the cloud already has a newer version (last-write-wins)
    if (code === 401) return 'unauthorized';
    if (code === 408 || code === 429 || code >= 500) return 'retry';
    return 'drop'; // a request the server will never accept (400, 403, 413): retrying would block the queue
  }

  function scheduleRetry() {
    failures += 1;
    status('offline');
    if (failures > RETRY_DELAYS.length) {
      gaveUp = true; // stays queued until `online`, the tab becoming visible again or the next load
      return;
    }
    const delay = RETRY_DELAYS[failures - 1] + Math.round(random() * 500);
    retryTimer = setTimeout(() => { retryTimer = 0; drain(); }, delay);
  }

  async function run() {
    while (queue.length && !stopped) {
      const op = queue[0];
      let result;
      let code = 0;
      try {
        code = await request(op);
        result = outcome(code);
      } catch (e) {
        result = 'retry';
      }
      if (result === 'unauthorized') {
        stopped = true;
        onUnauthorized();
        return;
      }
      if (result === 'retry') {
        scheduleRetry();
        return;
      }
      failures = 0;
      if (result === 'drop' && op.type === 'put') {
        // Kept in this browser until the server takes it (see the top of the file).
        held[op.uid] = { data: op.data, updated: op.updated, error: heldReason(code) };
        await heldChanged();
      } else if (result === 'drop') {
        console.warn('partitura: the server refused a sync operation', op.type, op.uid || '');
      } else if (op.type === 'put' && held[op.uid]) {
        delete held[op.uid];
        await heldChanged();
      }
      // A newer operation for the same uid may have replaced this one while it was in flight: that one stays.
      queue = queue.filter((one) => one !== op);
      await persist(queue);
    }
    if (!queue.length) status('saved');
  }

  function drain() {
    if (draining || retryTimer || gaveUp || stopped) return draining || Promise.resolve();
    draining = run().finally(() => {
      draining = null;
      // A save that arrived while the last request was finishing still has to go.
      if (queue.length && !retryTimer && !gaveUp && !stopped) drain();
    });
    return draining;
  }

  return {
    start,
    // One editor save: queue the differences, persist the outbox, then send.
    async save(value) {
      const offline = gaveUp || retryTimer;
      if (!commit(value)) {
        if (offline) status('offline');
        else if (!queue.length) status('saved');
        return draining || undefined;
      }
      status(offline ? 'offline' : 'saving');
      await persist(queue);
      return drain();
    },
    commit,
    drain,
    // The connection is back (or the page is visible again): retry now, with a fresh backoff.
    resume() {
      if (stopped) return Promise.resolve();
      clearTimeout(retryTimer);
      retryTimer = 0;
      gaveUp = false;
      failures = 0;
      if (queue.length) status('saving');
      return drain();
    },
    pending: () => queue.length,
    // Scores only this browser has (refused by the server): [{ uid, title, error }].
    held: heldList,
    ops: () => queue.slice(),
    get gaveUp() { return gaveUp; },
    get failures() { return failures; },
    stop() {
      stopped = true;
      clearTimeout(retryTimer);
    },
  };
}
