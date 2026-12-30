// The cloud store's core (src/client/remote-sync.js): the diff of each editor save, the outbox and its retries.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { applyOutbox, createSync, heldOps, RETRY_DELAYS } from '../src/client/remote-sync.js';
import { withoutUploaded } from '../src/client/storage.js';

const score = (uid, updated, extra = {}) => ({ uid, updated, title: `T ${uid}`, rows: [[]], ...extra });

// A fake server: records every request and answers with `answer(op)` (a status, or throws for a network failure).
function harness(answer = () => 200) {
  const sent = [];
  const persisted = [];
  const states = [];
  const sync = createSync({
    request: async (op) => {
      sent.push(op);
      return answer(op);
    },
    persist: async (queue) => { persisted.push(queue.slice()); },
    status: (state) => states.push(state),
    random: () => 0,
    now: () => 5000,
  });
  return { sync, sent, persisted, states };
}

const settle = () => new Promise((resolve) => setImmediate(resolve));

test('a save sends only the scores that changed, removed ones as deletes and the workspace when it changes', async () => {
  const { sync, sent } = harness();
  const a = score('aaaaaaaa', 1);
  const b = score('bbbbbbbb', 2);
  const c = score('cccccccc', 3);
  sync.start({ active: 0, scores: [a, b, c], folders: [] });

  // Nothing changed: nothing is sent.
  await sync.save({ active: 0, scores: [a, b, c], folders: [] });
  assert.equal(sent.length, 0);

  // b edited (new `updated`), c removed, a new score without uid, and the active tab moves.
  const b2 = { ...b, updated: 10 };
  const fresh = { title: 'Nueva', rows: [[]], updated: 11 };
  await sync.save({ active: 2, scores: [a, b2, fresh], folders: [] });
  const kinds = sent.map((op) => `${op.type}:${op.uid || ''}`);
  assert.deepEqual(kinds.slice(0, 3).sort(), ['delete:cccccccc', 'put:bbbbbbbb', `put:${fresh.uid}`].sort());
  assert.equal(kinds[3], 'workspace:', 'the workspace goes after the scores it names');
  assert.match(fresh.uid, /^[\w-]{4,32}$/, 'the new score got a uid, kept on the editor object');
  const ws = sent[3].body;
  assert.equal(ws.activeUid, fresh.uid);
  assert.deepEqual(ws.order, ['aaaaaaaa', 'bbbbbbbb', fresh.uid]);
  assert.equal(sent.find((op) => op.type === 'delete').updated, 5000, 'tombstones carry the current time');
  assert.equal(sent.find((op) => op.uid === 'bbbbbbbb').updated, 10);
});

test('closing a tab or moving a score to a folder is a change even without a new `updated`', async () => {
  const { sync, sent } = harness();
  const a = score('aaaaaaaa', 1);
  sync.start({ active: 0, scores: [a], folders: [] });
  await sync.save({ active: 0, scores: [{ ...a, folder: 'f1234' }], folders: [{ id: 'f1234', name: 'Coro' }] });
  assert.deepEqual(sent.map((op) => op.type), ['put', 'workspace']);
  assert.deepEqual(sent[1].body.folders, [{ id: 'f1234', name: 'Coro' }]);
});

test('demo scores are never sent', async () => {
  const { sync, sent } = harness();
  sync.start(null);
  await sync.save({ active: 0, scores: [score('aaaaaaaa', 1), { demo: true, demoId: 'x', updated: 2 }], folders: [] });
  assert.deepEqual(sent.map((op) => op.type + ':' + (op.uid || '')), ['put:aaaaaaaa', 'workspace:']);
});

test('operations on the same uid collapse in the outbox (only the newest is sent)', async () => {
  let online = false;
  const { sync, sent, persisted } = harness(() => { if (!online) throw new Error('offline'); return 200; });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const a = score('aaaaaaaa', 1);
    sync.start({ active: 0, scores: [a], folders: [] });
    await sync.save({ active: 0, scores: [{ ...a, updated: 2 }], folders: [] });
    await sync.save({ active: 0, scores: [{ ...a, updated: 3 }], folders: [] });
    await sync.save({ active: 0, scores: [{ ...a, updated: 4 }], folders: [] });
    const queue = sync.ops();
    assert.equal(queue.length, 1);
    assert.equal(queue[0].updated, 4);
    assert.equal(persisted.at(-1).length, 1, 'the persisted outbox is collapsed too');
    // Deleting it replaces the queued PUT with a DELETE.
    await sync.save({ active: 0, scores: [], folders: [] });
    assert.deepEqual(sync.ops().map((op) => op.type), ['delete', 'workspace']);
    online = true;
    await sync.resume();
    await settle();
    assert.deepEqual(sent.slice(-2).map((op) => op.type), ['delete', 'workspace']);
    assert.equal(sync.pending(), 0);
  } finally {
    mock.timers.reset();
  }
});

test('failures retry with exponential backoff (1, 2, 4, 8, 16 s); after 5 retries the outbox stays queued', async () => {
  const { sync, sent, states } = harness(() => { throw new Error('offline'); });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    sync.start(null);
    await sync.save({ active: 0, scores: [score('aaaaaaaa', 1)], folders: [] });
    assert.equal(sent.length, 1, 'first attempt right away');
    assert.equal(states.at(-1), 'offline');
    for (const [i, delay] of RETRY_DELAYS.entries()) {
      mock.timers.tick(delay - 1);
      await settle();
      assert.equal(sent.length, i + 1, `no retry before ${delay} ms`);
      mock.timers.tick(1);
      await settle();
      assert.equal(sent.length, i + 2, `retry ${i + 1} after ${delay} ms`);
    }
    assert.equal(sync.gaveUp, true);
    mock.timers.tick(10 * 60 * 1000);
    await settle();
    assert.equal(sent.length, 1 + RETRY_DELAYS.length, 'no more attempts on its own');
    assert.equal(sync.pending(), 2, 'the score and the workspace are still queued');
    assert.equal(states.at(-1), 'offline');
  } finally {
    mock.timers.reset();
  }
});

test('coming back online (or visible) retries at once and empties the outbox', async () => {
  let online = false;
  const { sync, sent, states } = harness(() => { if (!online) throw new Error('offline'); return 200; });
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    sync.start(null);
    await sync.save({ active: 0, scores: [score('aaaaaaaa', 1)], folders: [] });
    for (const delay of RETRY_DELAYS) { mock.timers.tick(delay); await settle(); }
    assert.equal(sync.gaveUp, true);
    online = true;
    await sync.resume();
    await settle();
    assert.equal(sync.pending(), 0);
    assert.equal(states.at(-1), 'saved');
    assert.equal(sent.length, RETRY_DELAYS.length + 1 + 2);
  } finally {
    mock.timers.reset();
  }
});

test('a stale write (409) counts as done; a refused score (400) is held, not lost; 5xx is retried', async () => {
  const answers = { aaaaaaaa: [409], bbbbbbbb: [400], cccccccc: [503, 200] };
  const { sync, sent } = harness((op) => (op.uid ? answers[op.uid].shift() : 200));
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    sync.start(null);
    await sync.save({ active: 0, scores: [score('aaaaaaaa', 1), score('bbbbbbbb', 1), score('cccccccc', 1)], folders: [] });
    assert.equal(sync.ops().length, 2, 'c (503) and the workspace wait');
    mock.timers.tick(RETRY_DELAYS[0]);
    await settle();
    assert.equal(sync.ops().length, 0);
    assert.deepEqual(sent.map((op) => op.uid || 'ws'), ['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'cccccccc', 'ws']);
    assert.deepEqual(sync.held().map((one) => [one.uid, one.error]), [['bbbbbbbb', 'invalid']]);
    assert.equal(sync.pending(), 0, 'the queue is empty; the held score is reported apart');
  } finally {
    mock.timers.reset();
  }
});

// A harness that also records the held record and the notice.
function heldHarness(answer) {
  const base = harness(answer);
  const records = [];
  const notices = [];
  const sync = createSync({
    request: async (op) => { base.sent.push(op); return answer(op); },
    persistHeld: async (value) => { records.push(value); },
    onHeld: (list) => notices.push(list),
    status: (state) => base.states.push(state),
    random: () => 0,
    now: () => 5000,
  });
  return { ...base, sync, records, notices };
}

test('refused scores (413 too large, 403 too many, 400 invalid) are held with their reason; the rest keeps syncing', async () => {
  const codes = { aaaaaaaa: 413, bbbbbbbb: 403, cccccccc: 400, dddddddd: 200 };
  const warn = mock.method(console, 'warn', () => {});
  try {
    const { sync, sent, records, notices, states } = heldHarness((op) => (op.type === 'put' ? codes[op.uid] : op.type === 'delete' ? 400 : 200));
    const big = score('aaaaaaaa', 1, { title: 'Grande' });
    sync.start({ active: 0, scores: [score('eeeeeeee', 1)], folders: [] });
    await sync.save({ active: 0, scores: [big, score('bbbbbbbb', 1), score('cccccccc', 1), score('dddddddd', 1)], folders: [] });
    assert.deepEqual(sent.map((op) => `${op.type}:${op.uid || ''}`).sort(), ['delete:eeeeeeee', 'put:aaaaaaaa', 'put:bbbbbbbb', 'put:cccccccc', 'put:dddddddd', 'workspace:'].sort());
    assert.equal(sync.ops().length, 0, 'every operation left the queue: nothing blocks it');
    assert.deepEqual(sync.held().map((one) => [one.uid, one.title, one.error]), [
      ['aaaaaaaa', 'Grande', 'too_large'],
      ['bbbbbbbb', 'T bbbbbbbb', 'too_many'],
      ['cccccccc', 'T cccccccc', 'invalid'],
    ]);
    assert.deepEqual(Object.keys(records.at(-1)).sort(), ['aaaaaaaa', 'bbbbbbbb', 'cccccccc']);
    assert.equal(records.at(-1).aaaaaaaa.data.title, 'Grande', 'the held record keeps the whole score');
    assert.equal(notices.at(-1).length, 3, 'the notice lists the three');
    assert.equal(warn.mock.callCount(), 1, 'only the refused delete is dropped (with a warning)');
    assert.equal(states.at(-1), 'saved');
  } finally {
    warn.mock.restore();
  }
});

test('a later edit of a held score is sent again and a 2xx releases it; deleting it releases it too', async () => {
  let accept = false;
  const { sync, sent, records, notices } = heldHarness((op) => (op.type === 'put' && op.uid === 'aaaaaaaa' && !accept ? 413 : 200));
  sync.start(null);
  const a = score('aaaaaaaa', 1);
  const b = score('bbbbbbbb', 1);
  await sync.save({ active: 0, scores: [a, b], folders: [] });
  assert.equal(sync.held().length, 1);
  await sync.save({ active: 0, scores: [{ ...a, updated: 2 }, b], folders: [] });
  assert.equal(sent.filter((op) => op.uid === 'aaaaaaaa').length, 2, 'the edit was sent again');
  assert.equal(sync.held().length, 1, 'still refused: still held, with the newer data');
  assert.equal(records.at(-1).aaaaaaaa.updated, 2);
  accept = true;
  await sync.save({ active: 0, scores: [{ ...a, updated: 3 }, b], folders: [] });
  assert.deepEqual(sync.held(), []);
  assert.deepEqual(records.at(-1), {}, 'the held record is emptied');
  assert.deepEqual(notices.at(-1), [], 'the notice goes away');

  accept = false;
  await sync.save({ active: 0, scores: [{ ...a, updated: 4 }, b], folders: [] });
  assert.equal(sync.held().length, 1);
  await sync.save({ active: 0, scores: [b], folders: [] });
  assert.deepEqual(sync.held(), [], 'deleted by the person: nothing to keep');
  assert.deepEqual(notices.at(-1), []);
});

test('at start held scores are layered over the cloud, shown, and sent once more (except too large); a 2xx clears them', async () => {
  const cloud = { active: 0, scores: [score('aaaaaaaa', 1), score('bbbbbbbb', 1)], folders: [] };
  const held = {
    bbbbbbbb: { data: score('bbbbbbbb', 7, { title: 'Mía' }), updated: 7, error: 'too_many' },
    cccccccc: { data: score('cccccccc', 7), updated: 7, error: 'invalid' },
    dddddddd: { data: score('dddddddd', 7), updated: 7, error: 'too_large' },
  };
  const outbox = [{ type: 'put', uid: 'cccccccc', data: score('cccccccc', 9, { title: 'Editada' }), updated: 9 }];
  const workspace = applyOutbox(cloud, [...heldOps(held), ...outbox]);
  assert.deepEqual(workspace.scores.map((one) => one.title), ['T aaaaaaaa', 'Mía', 'Editada', 'T dddddddd'], 'held over the cloud, the outbox over held');

  const { sync, sent, notices } = heldHarness(() => 200);
  sync.start(workspace, outbox, held);
  assert.equal(notices[0].length, 3, 'the notice is shown at once');
  await sync.drain();
  assert.deepEqual(sent.map((op) => `${op.uid}:${op.updated}`).sort(), ['bbbbbbbb:7', 'cccccccc:9'], 'one retry each; the outbox edit replaces the held copy; too large is not resent');
  assert.deepEqual(sync.held().map((one) => one.uid), ['dddddddd']);
  await sync.save({ active: 0, scores: workspace.scores, folders: [] });
  assert.equal(sent.length, 2, 'nothing else goes');
});

test('at start the outbox is replayed over the cloud copy and sent; untouched scores are not', async () => {
  const cloud = { active: 0, scores: [score('aaaaaaaa', 1), score('bbbbbbbb', 1), score('cccccccc', 1)], folders: [] };
  const outbox = [
    { type: 'put', uid: 'bbbbbbbb', data: score('bbbbbbbb', 9, { title: 'Editada' }), updated: 9 },
    { type: 'delete', uid: 'cccccccc', updated: 9 },
    { type: 'put', uid: 'dddddddd', data: score('dddddddd', 9), updated: 9 },
    { type: 'workspace', body: { activeUid: 'dddddddd', folders: [], order: ['dddddddd', 'aaaaaaaa', 'bbbbbbbb'] } },
  ];
  const workspace = applyOutbox(cloud, outbox);
  assert.deepEqual(workspace.scores.map((one) => one.uid), ['dddddddd', 'aaaaaaaa', 'bbbbbbbb']);
  assert.equal(workspace.active, 0);
  assert.equal(workspace.scores[2].title, 'Editada');

  const { sync, sent } = harness();
  sync.start(workspace, outbox);
  await sync.drain();
  assert.deepEqual(sent.map((op) => `${op.type}:${op.uid || ''}`), ['put:bbbbbbbb', 'delete:cccccccc', 'put:dddddddd', 'workspace:']);
  assert.equal(sync.pending(), 0);
  // The editor opens that workspace and saves it untouched: nothing else goes.
  await sync.save({ active: 0, scores: workspace.scores, folders: [] });
  assert.equal(sent.length, 4);
});

test('a 401 stops the sync and keeps the outbox', async () => {
  let unauthorized = 0;
  const sync = createSync({ request: async () => 401, onUnauthorized: () => { unauthorized += 1; } });
  sync.start(null);
  await sync.save({ active: 0, scores: [score('aaaaaaaa', 1)], folders: [] });
  assert.equal(unauthorized, 1);
  assert.equal(sync.pending(), 2);
});

test('sign-up compare-and-delete: only scores still stored as uploaded are removed; what another tab saved stays', () => {
  const one = score('aaaaaaaa', 1);
  const two = { title: 'Sin uid', rows: [[]], updated: 2 };
  const three = score('cccccccc', 3);
  const snapshot = [one, two, three].map((s) => JSON.stringify(s));
  // Meanwhile another tab edited `three`, added a new score and left a demo.
  const record = { active: 2, scores: [one, two, { ...three, updated: 4 }, score('dddddddd', 5), { demo: true, title: 'Demo' }], folders: [{ id: 'f1234', name: 'X' }] };
  const left = withoutUploaded(JSON.parse(JSON.stringify(record)), snapshot);
  assert.deepEqual(left.scores.map((s) => [s.uid, s.updated]), [['cccccccc', 4], ['dddddddd', 5]]);
  assert.equal(left.active, 0, 'the active score stays active');
  assert.deepEqual(left.folders, record.folders);
  // Everything uploaded (demos never count): nothing left.
  assert.equal(withoutUploaded({ active: 0, scores: [one, two, { demo: true }] }, snapshot), null);
  // Each uploaded text removes one copy only.
  assert.equal(withoutUploaded({ active: 0, scores: [one, one] }, [JSON.stringify(one)]).scores.length, 1);
  assert.equal(withoutUploaded(null, snapshot), null);
});
