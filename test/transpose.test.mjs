import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScoreModel } from '../src/client/score-model.js';
import { soundingNotes } from '../src/client/score-notes.js';

const M = createScoreModel();

function score() {
  const s = M.emptyScore();
  s.rows[0][0] = [{ d: 'q', n: 35 }, { d: 'q', n: 37 }];
  return M.sanitize(s);
}

test('transposition shifts what sounds, not the notation', () => {
  const s = score();
  assert.equal(M.setTranspose(s, 3), true);
  assert.equal(M.transposeOf(s), 3);
  assert.deepEqual(soundingNotes(s, M).map((n) => n.midi), [63, 67]);
  assert.deepEqual(s.rows[0][0].map((e) => e.n), [35, 37]);
});

test('transposition is limited to an octave each way, 0 is not saved and it survives sanitize', () => {
  const s = score();
  assert.equal(M.setTranspose(s, 13), false);
  assert.equal(M.setTranspose(s, -12), true);
  assert.equal(M.sanitize(JSON.parse(JSON.stringify(s))).transpose, -12);
  assert.equal(M.setTranspose(s, 0), true);
  assert.equal('transpose' in s, false);
  assert.equal(M.transposeOf(M.sanitize({ ...s, transpose: 40 })), 0);
});

test('the displayed copy moves the notes without touching the score', () => {
  const s = score();
  M.setTranspose(s, 2);
  const shown = M.transposedForDisplay(s);
  assert.deepEqual(shown.rows[0][0].map((e) => e.n), [36, 38]);
  assert.deepEqual(s.rows[0][0].map((e) => e.n), [35, 37]);
  assert.equal(M.transposedForDisplay(M.sanitize(M.emptyScore())).transpose, undefined);
});

test('the displayed copy transposes the key signature too', () => {
  const s = score();
  s.fifths = 1; // G
  M.setTranspose(s, 2);
  assert.equal(M.transposedForDisplay(s).fifths, 3); // A
  M.setTranspose(s, -1);
  assert.equal(M.transposedForDisplay(s).fifths, -6); // G down a semitone: Gb (flats going down)
  assert.equal(s.fifths, 1);
});

test('chord transposition is independent from the melody and renames chords', () => {
  const s = score();
  s.chords = { 0: [{ at: 0, name: 'Am7/G' }, { at: 48, name: 'Bb' }] };
  M.setTransposeChords(s, 3);
  assert.equal(M.transposeOf(s), 0);
  const shown = M.transposedForDisplay(s);
  assert.deepEqual(shown.chords[0].map((c) => c.name), ['Cm7/Bb', 'Db']);
  assert.deepEqual(shown.rows[0][0].map((e) => e.n), [35, 37]);
  assert.equal(s.chords[0][0].name, 'Am7/G');
  M.setTranspose(s, 2);
  assert.equal(M.transposedForDisplay(s).rows[0][0][0].n, 36);
  assert.equal(M.sanitize(JSON.parse(JSON.stringify(s))).transposeChords, 3);
  assert.equal(M.setTransposeChords(s, 0), true);
  assert.equal('transposeChords' in s, false);
});

test('chord names: sharps, solfege, add chords and unknown text', () => {
  const t = M.transposeChordName;
  assert.equal(t('C', 2), 'D');
  assert.equal(t('F#m', 1), 'Gm');
  assert.equal(t('Fadd9', 2), 'Gadd9');
  assert.equal(t('Lam', 3), 'Dom');
  assert.equal(t('Sib', -2), 'Lab');
  assert.equal(t('E', -12 + 12), 'E');
  assert.equal(t('???', 3), '???');
});
