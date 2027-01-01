import test from 'node:test';
import assert from 'node:assert/strict';
import { createScoreModel } from '../src/client/score-model.js';
import { createKeyPresses, harmonize, heldSize, spellMidi, writeHeld } from '../src/client/midi-keyboard.js';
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

const sounding = (score, mi) => { const measure = M.measures(score)[mi]; return measurePitches(score, M, measure, mi).map((p, i) => [p?.midi ?? null, measure[i].v, measure[i].at]); };

test('harmonize: same time and figure, another voice, and on to the next note of the line', () => {
  const score = blank({ rows: [[[{ d: 'q', dot: true, n: 39 }, { d: 'e', rest: true }, { d: 'h', n: 40 }], [{ d: 'w', n: 41 }]]] });
  let step = harmonize(M, score, { mi: 0, i: 0 }, [64]);
  assert.deepEqual(M.measures(score)[0].filter((ev) => ev.v === 2), [{ d: 'q', v: 2, dot: true, n: 37, at: 0 }]);
  assert.deepEqual(step.next, { mi: 0, i: 3 }); // over the rest
  step = harmonize(M, score, step.next, [76], step.voice); // above the melody: still the same line
  assert.deepEqual(step.next, { mi: 1, i: 0 });
  step = harmonize(M, score, step.next, [60, 64], step.voice);
  assert.equal(step.next, null);
  assert.deepEqual(M.measures(score).flatMap((m) => m.filter((ev) => !ev.rest).map((ev) => ev.v)), [1, 2, 1, 2, 1, 2, 2]);
  assert.equal(M.problems(score).length, 0);
});

test('harmonize skips the notes that already have the new voice, and a third voice starts its own round', () => {
  const score = blank({ rows: [[[{ d: 'q', n: 39 }, { d: 'q', n: 40 }, { d: 'q', n: 41 }]]] });
  harmonize(M, score, { mi: 0, i: 1 }, [60]);
  const melody = (at) => ({ mi: 0, i: M.measures(score)[0].findIndex((ev) => ev.v === 1 && ev.at === at) });
  const first = harmonize(M, score, melody(0), [60]);
  assert.deepEqual(first.next, melody(48));
  const third = harmonize(M, score, melody(0), [55]);
  assert.equal(third.voice, 3);
  assert.deepEqual(third.next, melody(24));
});

test('harmonize leaves every other pitch as it was, and refuses a unison or a pitch out of range', () => {
  const score = blank({ rows: [[[{ d: 'q', n: 42 }, { d: 'q', n: 35 }, { d: 'q', n: 37 }, { d: 'q', n: 37 }]]] });
  harmonize(M, score, { mi: 0, i: 0 }, [61]); // C#, then the melody's C natural
  assert.deepEqual(sounding(score, 0).filter(([, v]) => v === 1).map(([midi]) => midi), [72, 60, 64, 64]);
  harmonize(M, score, { mi: 0, i: 3 }, [63]); // against an E: D#, not Eb on the same line
  assert.deepEqual(M.measures(score)[0].filter((ev) => ev.v === 2).map((ev) => [ev.n, ev.acc]), [[35, '#'], [36, '#']]);
  const before = JSON.stringify(score);
  assert.equal(harmonize(M, score, { mi: 0, i: 0 }, [72]).error, 'duplicate');
  assert.equal(harmonize(M, score, { mi: 0, i: 0 }, [21]).error, 'range');
  assert.equal(JSON.stringify(score), before);
});

test('harmonize follows a tie over the barline and a triplet, and works on the lower staff', () => {
  const score = blank({ rows: [[[{ d: 'h', n: 39 }, { d: 'h', n: 40, tie: true }], [{ d: 'h', n: 40 }, { d: 'q', n: 41, tp: 1 }, { d: 'q', n: 42, tp: 1 }, { d: 'q', n: 43, tp: 1 }]]] });
  let step = harmonize(M, score, { mi: 0, i: 1 }, [66]);
  assert.equal(step.refs.length, 2);
  assert.equal(M.links(score).length, 2);
  assert.deepEqual(sounding(score, 1).filter(([, v]) => v === 2), [[66, 2, 0]]);
  while (step.next) step = harmonize(M, score, step.next, [60], step.voice);
  const triplet = M.measures(score)[1].filter((ev) => ev.v === 2 && ev.tp);
  assert.equal(triplet.length, 3);
  assert.equal(new Set(triplet.map((ev) => ev.tp)).size, 1);
  assert.notEqual(triplet[0].tp, 1);
  assert.deepEqual(triplet.map((ev) => ev.at), [48, 64, 80]);
  const piano = blank({ lower: { 0: [{ d: 'h', n: 28 }, { d: 'h', n: 29 }] } });
  assert.deepEqual(harmonize(M, piano, { s: 1, mi: 0, i: 0 }, [41]).next, { s: 1, mi: 0, i: 2 });
});

test('harmonize a tie inside a measure keeps the pitches of the melody', () => {
  const score = blank({ rows: [[[{ d: 'q', n: 42, acc: '#', tie: true }, { d: 'q', n: 42 }, { d: 'q', n: 39 }, { d: 'q', n: 40 }]]] });
  const { refs, next } = harmonize(M, score, { mi: 0, i: 0 }, [66]);
  assert.equal(refs.length, 2);
  assert.deepEqual(sounding(score, 0), [[73, 1, 0], [66, 2, 0], [73, 1, 24], [66, 2, 24], [67, 1, 48], [69, 1, 72]]);
  assert.deepEqual(next, { mi: 0, i: 4 });
});
