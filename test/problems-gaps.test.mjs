import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createScoreModel } from '../src/client/score-model.js';

const M = createScoreModel();
const ev = (d, n, at, v) => ({ d, n, at, v });

test('huecos entre voces que no se pueden cerrar no son un exceso: cada voz suma el compas', () => {
  // 6/8 (72): voz 1 e q _ e q (hueco de 24) y voz 2 q _ q _ q (huecos de 12): el fin llega a 96 pero cada voz suma 72.
  const score = { ...M.emptyScore(), clef: 'treble', meter: '6/8' };
  score.rows[0][0] = [ev('e', 37, 0, 1), ev('q', 35, 12, 1), ev('e', 37, 60, 1), ev('q', 35, 72, 1),
    ev('q', 28, 0, 2), ev('q', 30, 36, 2), ev('q', 32, 72, 2)];
  assert.ok(M.measureLength(score.rows[0][0]) > 72);
  assert.deepEqual(M.problems(score), []);
});

test('un exceso real (la voz suma mas que el compas) sigue marcandose y se reevalua al corregirlo', () => {
  const score = { ...M.emptyScore(), clef: 'treble', meter: '6/8' };
  score.rows[0][0] = [ev('q', 35, 0, 1), ev('q', 35, 24, 1), ev('q', 35, 48, 1), ev('e', 35, 72, 1)];
  assert.deepEqual(M.problems(score), [{ mi: 0, staff: 0, extra: 12 }]);
  score.rows[0][0].pop();
  assert.deepEqual(M.problems(score), []);
});
