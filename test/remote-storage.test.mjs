// The cloud store's core (src/client/remote-sync.js): the diff of each editor save, the outbox and its retries.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { applyOutbox, createSync, RETRY_DELAYS } from '../src/client/remote-sync.js';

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

test('a stale write (409) counts as done; a request the server refuses (400) is dropped; 5xx is retried', async () => {
  const answers = { aaaaaaaa: [409], bbbbbbbb: [400], cccccccc: [503, 200] };
  const { sync, sent } = harness((op) => (op.uid ? answers[op.uid].shift() : 200));
  mock.timers.enable({ apis: ['setTimeout'] });
  const warn = mock.method(console, 'warn', () => {});
  try {
    sync.start(null);
    await sync.save({ active: 0, scores: [score('aaaaaaaa', 1), score('bbbbbbbb', 1), score('cccccccc', 1)], folders: [] });
    assert.equal(sync.pending(), 2, 'c (503) and the workspace wait');
    mock.timers.tick(RETRY_DELAYS[0]);
    await settle();
    assert.equal(sync.pending(), 0);
    assert.deepEqual(sent.map((op) => op.uid || 'ws'), ['aaaaaaaa', 'bbbbbbbb', 'cccccccc', 'cccccccc', 'ws']);
    assert.equal(warn.mock.callCount(), 1);
  } finally {
    warn.mock.restore();
    mock.timers.reset();
  }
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
