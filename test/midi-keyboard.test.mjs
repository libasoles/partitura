import test from 'node:test';
import assert from 'node:assert/strict';
import { createScoreModel } from '../src/client/score-model.js';
import { createKeyPresses, heldSize, spellMidi, writeHeld } from '../src/client/midi-keyboard.js';
import { measurePitches, soundingNotes } from '../src/client/score-notes.js';

const M = createScoreModel({ grandStaff: true, choir: true });
const blank = (extra = {}) => Object.assign(M.emptyScore(), { instrument: 'piano' }, extra);
const shape = (measure) => measure.map(({ d, dot, n, acc, at, tie }) => [d + (dot ? '.' : ''), n, acc || '', at, Boolean(tie)]);

test('the figure follows how long the key is held, at the tempo of the score', () => {
  assert.deepEqual([40, 125, 250, 500, 750, 1000, 1500, 2000, 9000].map((ms) => heldSize(ms, 120)), [6, 6, 12, 24, 36, 48, 72, 96, 96]);
  assert.equal(heldSize(500, 60), 12);
  assert.equal(heldSize(430, 120), 24); // a slightly short quarter
});

test('every pitch is spelled back to itself in every key', () => {
  for (let fifths = -7; fifths <= 7; fifths += 1) for (let midi = 30; midi < 85; midi += 1) {
    const { n, alter } = spellMidi(midi, fifths);
    assert.equal(12 * Math.floor(n / 7) + [0, 2, 4, 5, 7, 9, 11][n % 7] + alter, midi);
  }
  assert.deepEqual(spellMidi(60), { n: 35, alter: 0 });
  assert.deepEqual(spellMidi(66, -2), { n: 38, alter: 1 }); // F# in G minor
  assert.deepEqual(spellMidi(70, -1), { n: 41, alter: -1 }); // Bb in F
});

test('notes follow one another in the measure and move on when it is full', () => {
  const score = blank();
  for (const midi of [60, 62, 64, 65, 67]) writeHeld(M, score, { mi: 0, midis: [midi], size: 24 });
  const [first, second] = M.measures(score);
  assert.deepEqual(shape(first), [['q', 35, '', 0, false], ['q', 36, '', 24, false], ['q', 37, '', 48, false], ['q', 38, '', 72, false]]);
  assert.deepEqual(shape(second), [['q', 39, '', 0, false]]);
});

test('what does not fit goes on tied in the next measure, and sounds as one note', () => {
  const score = blank({ meter: '3/4' });
  writeHeld(M, score, { mi: 0, midis: [60], size: 48 });
  const refs = writeHeld(M, score, { mi: 0, midis: [66], size: 48 });
  assert.deepEqual(refs, [{ mi: 0, i: 1 }, { mi: 1, i: 0 }]);
  assert.deepEqual(shape(M.measures(score)[0])[1], ['q', 38, '#', 48, true]);
  assert.deepEqual(shape(M.measures(score)[1]), [['q', 38, '#', 0, false]]);
  assert.equal(M.links(score).length, 1);
  assert.equal(soundingNotes(score, M).length, 2);
});

test('a note is cut at the barline when the next measure already has music', () => {
  const score = blank({ rows: [[[{ d: 'h', dot: true, n: 35, at: 0 }], [{ d: 'w', n: 40, at: 0 }]]] });
  writeHeld(M, score, { mi: 0, midis: [60], size: 96 });
  assert.deepEqual(shape(M.measures(score)[0])[1], ['q', 35, '', 72, false]);
  assert.equal(M.measures(score)[1].length, 1);
});

test('a full score grows', () => {
  const score = blank({ rows: [[[{ d: 'w', n: 35, at: 0 }]]] });
  const refs = writeHeld(M, score, { mi: 0, midis: [60], size: 24 });
  assert.deepEqual(refs, [{ mi: 1, i: 0 }]);
});

test('keys pressed together are a chord in one voice, also across a tie and next to other voices', () => {
  const score = blank();
  writeHeld(M, score, { mi: 0, midis: [60, 64, 67], size: 72 });
  writeHeld(M, score, { mi: 0, midis: [60, 61], size: 48 });
  const measure = M.settle(M.measures(score)[0]);
  assert.equal(M.voices(measure).length, 1);
  assert.deepEqual(measurePitches(score, M, measure, 0).map((p) => p.midi), [60, 64, 67, 60, 61]);
  assert.equal(M.links(score).length, 2);
  assert.equal(M.problems(score).length, 0);
});

test('an earlier accidental in the measure is taken into account', () => {
  const score = blank();
  for (const midi of [66, 66, 65]) writeHeld(M, score, { mi: 0, midis: [midi], size: 24 });
  assert.deepEqual(M.measures(score)[0].map((ev) => ev.acc || ''), ['#', '', 'n']);
});

test('the lower staff is written on its own, and a pitch out of range changes nothing', () => {
  const score = blank();
  assert.deepEqual(writeHeld(M, score, { mi: 2, staff: 1, midis: [48], size: 24 }), [{ s: 1, mi: 2, i: 0 }]);
  const before = JSON.stringify(score);
  assert.equal(writeHeld(M, score, { mi: 0, midis: [21], size: 24 }), null);
  assert.equal(JSON.stringify(score), before);
});

test('key presses: chords, legato order, and lost releases', () => {
  const out = [];
  const keys = createKeyPresses((midis, ms) => out.push([midis, ms]));
  keys.down(60, 0); keys.down(64, 30); keys.up(60, 400); keys.up(64, 500);
  keys.down(62, 1000); keys.down(65, 1400); keys.up(65, 1500); // released before the earlier one
  assert.equal(out.length, 1);
  keys.up(62, 1600);
  keys.down(67, 2000); keys.down(67, 2500); keys.up(67, 3000);
  assert.deepEqual(out, [[[60, 64], 500], [[62], 600], [[65], 100], [[67], 500], [[67], 500]]);
  keys.down(60, 4000); keys.clear(); keys.up(60, 4500);
  assert.equal(out.length, 5);
});
