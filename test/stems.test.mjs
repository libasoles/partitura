import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScoreModel } from '../src/client/score-model.js';

const M = createScoreModel({ grandStaff: true });

function score() {
  const s = M.emptyScore();
  s.rows[0][0] = [{ d: 'q', n: 35 }, { d: 'q', n: 37 }, { d: 'q', rest: true }, { d: 'q', n: 30 }];
  return M.sanitize(s);
}

const stems = (xml, prefix = 'e') => [...xml.matchAll(new RegExp(`<note id="${prefix}0-(\\d+)">.*?</note>`, 'g'))]
  .map((m) => [Number(m[1]), (/<stem>(\w+)<\/stem>/.exec(m[0]) || [])[1] || null]);

test('setStems fixes the stem direction of the selected notes and skips rests', () => {
  const s = score();
  assert.equal(M.setStems(s, [{ mi: 0, i: 0 }, { mi: 0, i: 2 }], 'down'), true);
  assert.equal(s.rows[0][0][0].stem, 'down');
  assert.equal('stem' in s.rows[0][0][2], false);
  assert.equal(M.setStems(s, [{ mi: 0, i: 0 }], 'down'), false, 'nothing changes, no history entry');
  assert.equal(M.setStems(s, [{ mi: 0, i: 2 }], 'up'), false, 'a rest has no stem');
  assert.equal(M.setStems(s, [{ mi: 0, i: 0 }], 'up'), true);
  assert.equal(s.rows[0][0][0].stem, 'up');
});

test('the chosen direction is exported and survives sanitize', () => {
  const s = score();
  M.setStems(s, [{ mi: 0, i: 0 }], 'down');
  M.setStems(s, [{ mi: 0, i: 3 }], 'up');
  const clean = M.sanitize(JSON.parse(JSON.stringify(s)));
  assert.equal(clean.rows[0][0][0].stem, 'down');
  assert.equal(M.sanitize({ ...s, rows: [[[{ d: 'q', n: 35, stem: 'sideways' }]]] }).rows[0][0][0].stem, undefined);
  assert.deepEqual(stems(M.toMusicXml(clean)), [[0, 'down'], [1, null], [2, null], [3, 'up']]);
});

test('the chosen direction overrides the voice convention, also in the lower staff', () => {
  const s = M.emptyScore();
  s.instrument = 'piano';
  s.rows[0][0] = [{ d: 'h', n: 37, v: 1, at: 0 }, { d: 'h', n: 30, v: 2, at: 0 }];
  const clean = M.sanitize(s);
  M.measures(clean, 1)[0].push({ d: 'w', n: 20 });
  M.setStems(clean, [{ mi: 0, i: 0 }, { s: 1, mi: 0, i: 0 }], 'down');
  const xml = M.toMusicXml(clean);
  assert.deepEqual(stems(xml), [[0, 'down'], [1, 'down']]);
  assert.deepEqual(stems(xml, 'l'), [[0, 'down']]);
});

test('a chord takes the direction chosen on any of its notes', () => {
  const s = M.emptyScore();
  s.rows[0][0] = [{ d: 'q', n: 30, v: 1, at: 0 }, { d: 'q', n: 32, v: 1, at: 0 }];
  const clean = M.sanitize(s);
  M.setStems(clean, [{ mi: 0, i: 1 }], 'up');
  assert.equal([...M.toMusicXml(clean).matchAll(/<stem>up<\/stem>/g)].length, 2);
});
