import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScoreModel } from '../src/client/score-model.js';
import { HANDOFF_MEASURES, decodeHandoff, encodeHandoff, fragmentWithoutHandoff, handoffUrl } from '../src/client/score-handoff.js';

const M = createScoreModel({ defaultClef: 'guitar' });

function scoreWith(measureCount) {
  const s = M.emptyScore();
  while (M.measures(s).length < measureCount) M.insertMeasure(s, M.measures(s).length);
  while (M.measures(s).length > measureCount) M.removeMeasureAt(s, M.measures(s).length - 1);
  s.rows[0][0] = [{ d: 'q', n: 35 }, { d: 'q', n: 37 }];
  s.title = 'Estudio';
  s.uid = 'abc12345';
  s.chords = { [measureCount - 1]: [{ at: 0, name: 'Am' }] };
  return M.sanitize(s);
}

test('a score travels in the fragment and comes back intact', async () => {
  const s = scoreWith(4);
  const url = await handoffUrl('https://partitura.com.ar/es/?utm_source=guitar-chords', s, M);
  const { hash, search } = new URL(url);
  assert.equal(search, '?utm_source=guitar-chords');
  assert.match(hash, /^#import=[A-Za-z0-9_-]+$/);
  const back = await decodeHandoff(hash);
  assert.equal(back.cut, false);
  assert.equal(back.score.title, 'Estudio');
  assert.equal(back.score.uid, undefined);
  assert.deepEqual(M.sanitize(back.score).rows[0][0].map((e) => e.n), [35, 37]);
  assert.equal(M.measures(back.score).length, M.measures(s).length);
});

test(`only the first ${HANDOFF_MEASURES} measures travel`, async () => {
  const s = scoreWith(50);
  const back = await decodeHandoff('#' + await encodeHandoff(s, M));
  assert.equal(back.cut, true);
  assert.equal(M.measures(back.score).length, HANDOFF_MEASURES);
  assert.equal(back.score.chords, undefined, 'data of the dropped measures goes with them');
  assert.equal(M.measures(s).length, 50, 'the original is not touched');
});

test('a score without notes is not sent', async () => {
  assert.equal(await encodeHandoff(M.emptyScore(), M), null);
  assert.equal(await handoffUrl('https://partitura.com.ar/es/', M.emptyScore(), M), 'https://partitura.com.ar/es/');
});

test('the Pro fragment is kept beside the import', async () => {
  const url = await handoffUrl('https://partitura.com.ar/es/#pro', scoreWith(2), M);
  const { hash } = new URL(url);
  assert.match(hash, /^#pro&import=/);
  assert.equal(fragmentWithoutHandoff(hash), 'pro');
  assert.ok(await decodeHandoff(hash));
});

test('a broken fragment is ignored', async () => {
  assert.equal(await decodeHandoff('#import=not-deflate'), null);
  assert.equal(await decodeHandoff('#pro'), null);
});
