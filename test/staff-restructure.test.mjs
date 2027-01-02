import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScoreModel } from '../src/client/score-model.js';
import { soundingNotes } from '../src/client/score-notes.js';
import { choirColumns } from '../src/client/score-intervals.js';

const M = createScoreModel({ grandStaff: true, choir: true });
const free = createScoreModel({ grandStaff: true });

// Guitarra con tres voces: cada pentagrama tiene una redonda distinta.
function three() {
  const score = M.emptyScore();
  M.setInstrument(score, 'guitar');
  M.setGuitarParts(score, 3);
  score.rows[0][0] = [{ d: 'w', n: 40 }];
  score.lower = { 0: [{ d: 'w', n: 37 }] };
  score.lower2 = { 0: [{ d: 'w', n: 30 }] };
  return M.sanitize(score);
}

const pitches = (score, staff) => M.measures(score, staff)[0].map((ev) => ev.n);

test('joining two staves keeps both as separate voices of one staff and renumbers the rest', () => {
  const score = three();
  assert.ok(M.joinStaves(score, [1, 2]));
  assert.equal(M.stavesOf(score), 2);
  assert.deepEqual(pitches(score, 0), [40]);
  assert.deepEqual(pitches(score, 1), [37, 30]);
  assert.deepEqual(M.measures(score, 1)[0].map((ev) => ev.v), [1, 2]);
  assert.deepEqual(M.voices(M.measures(score, 1)[0]).map((voice) => voice.groups.length), [1, 1]);
  assert.deepEqual([0, 1].map((k) => M.legendOf(score, 1, k)), [2, 3]);
  assert.equal(M.legendOf(score, 0, 0), 1);
  assert.deepEqual(M.legendsOf(score, 1), [2, 3]);
});

test('the legend selects the joined voices on their own, in audio and in intervals', () => {
  const score = three();
  M.joinStaves(score, [1, 2]);
  const only3 = soundingNotes(score, M, new Set([3]));
  assert.equal(only3.length, 1);
  assert.equal(only3[0].midi, soundingNotes(score, M, null).sort((a, b) => a.midi - b.midi)[0].midi);
  assert.equal(choirColumns(score, 0, M, new Set([1])).length, 0);
  assert.equal(choirColumns(score, 0, M, new Set([1, 3])).length, 1);
});

test('separating the voices of a staff moves the chosen ones to a new staff below', () => {
  const score = three();
  M.joinStaves(score, [1, 2]);
  assert.ok(M.splitStaff(score, 1, [3]));
  assert.equal(M.stavesOf(score), 3);
  assert.deepEqual([0, 1, 2].map((staff) => pitches(score, staff)), [[40], [37], [30]]);
  assert.deepEqual([0, 1, 2].map((staff) => M.legendOf(score, staff, 0)), [1, 2, 3]);
});

test('a single guitar staff with two voices splits into two staves', () => {
  const score = M.emptyScore();
  M.setInstrument(score, 'guitar');
  score.rows[0][0] = [{ d: 'w', n: 40, v: 1 }, { d: 'w', n: 33, v: 2 }];
  M.sanitize(score);
  assert.deepEqual(M.legendsOf(score, 0), [1, 2]);
  assert.ok(M.splitStaff(score, 0, [2]));
  assert.equal(M.stavesOf(score), 2);
  assert.deepEqual([pitches(score, 0), pitches(score, 1)], [[40], [33]]);
  assert.ok(M.joinStaves(score, [0, 1]));
  assert.equal(M.stavesOf(score), 1);
  assert.deepEqual(pitches(score, 0).sort(), [33, 40]);
});

test('unrelated voices keep their order when only some staves are joined or split', () => {
  const score = three();
  assert.ok(M.joinStaves(score, [0, 2]));
  assert.deepEqual([pitches(score, 0), pitches(score, 1)], [[40, 30], [37]]);
  assert.deepEqual([0, 1].map((k) => M.legendOf(score, 0, k)), [1, 3]);
  assert.equal(M.legendOf(score, 1, 0), 2);
});

test('joined voices and their legend survive sanitization', () => {
  const score = three();
  M.joinStaves(score, [1, 2]);
  const saved = M.sanitize(JSON.parse(JSON.stringify(score)));
  assert.deepEqual(saved.voiceMap?.[1], [2, 3]);
  assert.equal(M.stavesOf(saved), 2);
  assert.deepEqual(pitches(saved, 1), [37, 30]);
});

test('the clefs and registers follow their staves', () => {
  const score = M.emptyScore();
  M.setInstrument(score, 'voices');
  M.setParts(score, 4);
  M.setRegister(score, 0, 'soprano');
  assert.ok(M.joinStaves(score, [0, 1]));
  assert.equal(M.stavesOf(score), 3);
  assert.deepEqual([0, 1, 2].map((staff) => M.registerOf(score, staff)), ['soprano', 'tenor', 'bass']);
});

test('refusals leave the score untouched', () => {
  const score = three();
  const before = JSON.stringify(score);
  assert.equal(M.joinStaves(score, [1]), false);
  assert.equal(M.splitStaff(score, 0, [1]), false);
  const unison = three();
  unison.lower2 = { 0: [{ d: 'w', n: 37 }] };
  const saved = JSON.stringify(unison);
  assert.equal(M.joinStaves(unison, [1, 2]), false);
  assert.equal(JSON.stringify(unison), saved);
  assert.equal(JSON.stringify(score), before);
  const choir = M.emptyScore();
  M.setInstrument(choir, 'voices');
  M.setParts(choir, 2);
  assert.equal(M.joinStaves(choir, [0, 1]), false);
  const plain = free.emptyScore();
  free.setInstrument(plain, 'guitar');
  assert.equal(free.joinStaves(plain, [0, 1]), false);
});

test('there is no room to separate beyond four staves', () => {
  const score = M.emptyScore();
  M.setInstrument(score, 'guitar');
  M.setGuitarParts(score, 4);
  score.rows[0][0] = [{ d: 'w', n: 40, v: 1 }, { d: 'w', n: 33, v: 2 }];
  assert.equal(M.splitStaff(score, 0, [2]), false);
});

test('splitting keeps the shared rests on both staves', () => {
  const score = M.emptyScore();
  M.setInstrument(score, 'guitar');
  score.rows[0][0] = [
    { d: 'h', rest: true, v: 1, at: 0 },
    { d: 'q', n: 40, v: 1, at: 2 }, { d: 'q', n: 33, v: 2, at: 2 },
    { d: 'q', n: 41, v: 1, at: 3 }, { d: 'q', n: 35, v: 2, at: 3 },
  ];
  M.sanitize(score);
  assert.ok(M.splitStaff(score, 0, [2]));
  assert.ok(M.measures(score, 0)[0].some((ev) => ev.rest && ev.at === 0));
  assert.ok(M.measures(score, 1)[0].some((ev) => ev.rest && ev.at === 0));
});

// Melodía en 6/8 con una tercera debajo, escrita (o pegada) en el primer pentagrama de una partitura con varios.
const thirds = () => {
  const ev = (d, n, at, v, dot) => ({ d, n, at, v, ...(dot ? { dot: true } : {}) });
  return [
    [[35, 33, 0, 'e', true], [34, 32, 18, 's'], [33, 31, 24, 'e'], [34, 32, 36, 'e', true], [33, 31, 54, 's'], [32, 30, 60, 'e']],
    [[35, 33, 0, 'e', true], [34, 32, 18, 's'], [32, 30, 24, 'e'], [33, 31, 36, 'e'], [31, 28, 48, 'q']],
  ].map((bar) => bar.flatMap(([top, low, at, d, dot]) => [ev(d, top, at, 1, dot), ev(d, low, at, 2, dot)]));
};
function withThirds(instrument, parts) {
  const score = M.emptyScore();
  M.setInstrument(score, instrument);
  (instrument === 'voices' ? M.setParts : M.setGuitarParts)(score, parts);
  score.meter = '6/8';
  score.rows[0].splice(0, 2, ...thirds());
  if (parts > 1) score.lower = { 0: [{ d: 'h', dot: true, n: 29 }] };
  return M.sanitize(score);
}

for (const [instrument, parts] of [['guitar', 1], ['guitar', 2], ['guitar', 3], ['voices', 1], ['voices', 2], ['voices', 3]]) {
  test(`${instrument}, ${parts} staves: a third written under the melody is a voice of its own and splits off`, () => {
    const score = withThirds(instrument, parts);
    const legends = M.legendsOf(score, 0);
    assert.equal(legends.length, 2);
    assert.equal(legends[0], 1);
    const others = Array.from({ length: parts - 1 }, (_, k) => M.legendOf(score, k + 1, 0));
    assert.ok(!others.includes(legends[1]), 'the new voice takes a number no staff uses');
    assert.ok(M.splitStaff(score, 0, [legends[1]]));
    assert.equal(M.stavesOf(score), parts + 1);
    assert.deepEqual([0, 1].map((staff) => pitches(score, staff)), [[35, 34, 33, 34, 33, 32], [33, 32, 31, 32, 31, 30]]);
    // Every staff keeps its own number: the ones below are not taken for the voice that was split off.
    assert.deepEqual(Array.from({ length: parts + 1 }, (_, staff) => M.legendOf(score, staff, 0)), [1, legends[1], ...others]);
  });
}

test('a voice written inside a staff does not use up the number a duplicated voice needs', () => {
  const score = withThirds('voices', 3);
  score.lower2 = { 0: [{ d: 'h', dot: true, n: 24 }] };
  const copies = M.duplicateVoice(score, [2], 2, [0, 1].flatMap((mi) => score.rows[0][mi].flatMap((ev, i) => (ev.v === 2 ? [{ mi, i }] : []))));
  assert.ok(copies);
  assert.deepEqual([0, 1, 2].map((k) => M.legendOf(score, 0, k)), [1, 1, 4]);
});
