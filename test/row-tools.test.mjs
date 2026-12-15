import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScoreModel } from '../src/client/score-model.js';

const M = createScoreModel({});
const note = (n) => ({ n, d: 'q', at: 0 });

// Tres renglones de 2 compases; la primera figura de cada compas identifica el compas.
function build() {
  const score = M.emptyScore();
  score.rows = [0, 1, 2].map((r) => [0, 1].map((k) => [note(60 + r * 2 + k)]));
  return score;
}
const ids = (score) => score.rows.map((row) => row.map((m) => m[0].n));

test('moveRow reordena renglones completos', () => {
  const score = build();
  assert.ok(M.moveRow(score, 0, 2));
  assert.deepEqual(ids(score), [[62, 63], [64, 65], [60, 61]]);
  assert.ok(M.moveRow(score, 2, 0));
  assert.deepEqual(ids(score), [[60, 61], [62, 63], [64, 65]]);
  assert.equal(M.moveRow(score, 1, 1), false);
  assert.equal(M.moveRow(score, 0, 5), false);
});

test('moveRow lleva consigo la armadura y la metrica de cada renglon', () => {
  const score = build();
  score.keys = { 2: 2 };
  score.meters = { 4: '3/4' };
  assert.ok(M.moveRow(score, 1, 0));
  assert.equal(M.keyAt(score, 0), 2);
  assert.equal(M.keyAt(score, 2), 0);
  assert.equal(M.meterAt(score, 4), '3/4');
});

test('duplicateRow agrega una copia justo debajo, independiente del original', () => {
  const score = build();
  assert.ok(M.duplicateRow(score, 1));
  assert.deepEqual(ids(score), [[60, 61], [62, 63], [62, 63], [64, 65]]);
  score.rows[2][0][0].n = 99;
  assert.equal(score.rows[1][0][0].n, 62);
});

test('duplicateRow conserva armadura y metrica propias del renglon y las del siguiente', () => {
  const score = build();
  score.keys = { 2: 3, 4: 1 };
  score.meters = { 2: '3/4' };
  assert.ok(M.duplicateRow(score, 1));
  [2, 3, 4, 5].forEach((mi) => assert.equal(M.keyAt(score, mi), 3, 'compas ' + mi));
  assert.equal(M.keyAt(score, 6), 1);
  assert.equal(M.meterAt(score, 4), '3/4');
  assert.equal(M.meterAt(score, 6), '3/4');
});

test('duplicateRow copia acordes del renglon y desplaza los siguientes', () => {
  const score = build();
  score.chords = { 2: [{ at: 0, name: 'Am' }], 4: [{ at: 0, name: 'G' }] };
  assert.ok(M.duplicateRow(score, 1));
  assert.equal(score.chords[2][0].name, 'Am');
  assert.equal(score.chords[4][0].name, 'Am');
  assert.equal(score.chords[6][0].name, 'G');
});

test('duplicateRow del ultimo renglon deja la barra final solo en la copia', () => {
  const score = build();
  score.barlines = { 5: { end: true } };
  assert.ok(M.duplicateRow(score, 2));
  assert.equal(score.barlines[5], undefined);
  assert.equal(score.barlines[7].end, true);
});

test('removeRow quita el renglon con sus datos y conserva al menos uno', () => {
  const score = build();
  score.chords = { 2: [{ at: 0, name: 'Am' }], 4: [{ at: 0, name: 'G' }] };
  assert.ok(M.removeRow(score, 1));
  assert.deepEqual(ids(score), [[60, 61], [64, 65]]);
  assert.deepEqual(Object.keys(score.chords), ['2']);
  assert.equal(score.chords[2][0].name, 'G');
  assert.ok(M.removeRow(score, 1));
  assert.equal(M.removeRow(score, 0), false);
  assert.equal(score.rows.length, 1);
});
