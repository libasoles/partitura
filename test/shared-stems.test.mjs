import test from 'node:test';
import assert from 'node:assert/strict';
import { createScoreModel } from '../src/client/score-model.js';

const M = createScoreModel();
const line = (v, ...figures) => { let at = 0; return figures.map(([d, n, extra]) => { const ev = { d, n, v, at, ...extra }; at += M.length(ev); return ev; }); };
const scoreOf = (...lines) => { const score = M.emptyScore(); score.rows[0][0] = M.settle(lines.flat().sort((a, b) => a.at - b.at)); return score; };
const count = (xml, text) => xml.split(text).length - 1;
const drawn = (score) => M.toMusicXml(score, { sharedStems: true });
const low = () => line(3, ['e', 35], ['e', 37], ['q', 36], ['h', 36]);

test('two upper voices with the same rhythm share stems and beams; the export keeps them apart', () => {
  const score = scoreOf(line(1, ['e', 49], ['e', 48], ['q', 47], ['h', 46]), line(2, ['e', 39], ['e', 41], ['q', 42], ['h', 43]), low());
  const before = JSON.stringify(score);
  assert.equal(count(drawn(score), '<chord/>'), 4);
  assert.equal(count(drawn(score), '<beam number="1">begin'), 2);
  assert.equal(count(M.toMusicXml(score), '<chord/>'), 0);
  assert.equal(count(M.toMusicXml(score), '<beam number="1">begin'), 3);
  assert.equal(JSON.stringify(score), before);
});

test('only the stretches with the same rhythm are shared, and a beamed group is never split', () => {
  const score = scoreOf(line(1, ['e', 49], ['e', 48], ['q', 47], ['h', 46]), line(2, ['q', 39], ['q', 42], ['h', 43]), low());
  assert.equal(count(drawn(score), '<chord/>'), 2);
  const sixteenths = scoreOf(line(1, ['e', 49], ['e', 48], ['h', 46]), line(2, ['e', 39], ['s', 41], ['s', 42], ['h', 43]), low());
  assert.equal(count(drawn(sixteenths), '<chord/>'), 1);
});

test('two voices, a stem chosen the other way, a slur or the same line keep their own stems', () => {
  const first = () => line(1, ['q', 46], ['q', 45]);
  assert.equal(count(drawn(scoreOf(first(), line(2, ['q', 39], ['q', 40]))), '<chord/>'), 0);
  assert.equal(count(drawn(scoreOf(first(), line(2, ['q', 41, { stem: 'down' }], ['q', 40]), low())), '<chord/>'), 1);
  assert.equal(count(drawn(scoreOf(first(), line(2, ['q', 41, { slur: true }], ['q', 40]), low())), '<chord/>'), 0);
  assert.equal(count(drawn(scoreOf(first(), line(2, ['q', 46, { acc: '#' }], ['q', 40]), low())), '<chord/>'), 1);
});

test('a triplet is shared whole, with one bracket', () => {
  const triplet = (tp) => ({ tp });
  const upper = (v, tp, n) => line(v, ['q', n, triplet(tp)], ['q', n - 1, triplet(tp)], ['q', n - 2, triplet(tp)], ['h', n]);
  const xml = drawn(scoreOf(upper(1, 1, 46), upper(2, 2, 42), low()));
  assert.equal(count(xml, '<chord/>'), 4);
  assert.equal(count(xml, '<tuplet type="start"/>'), 1);
});
