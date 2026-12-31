import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMParser } from 'linkedom';
import { createScoreModel } from '../src/client/score-model.js';
import IO from '../src/client/score-io.js';
import { DEMOS } from '../src/client/demos.js';

// Lo mismo que arma runtime.js: 2 voces visibles sin sesion, 4 con Pro.
const model = (maxParts) => createScoreModel({ grandStaff: true, choir: true, maxParts });
const file = (demo) => readFileSync(new URL('../public' + decodeURIComponent(demo.url), import.meta.url), 'utf8');
const notes = (score) => [...score.rows.flat(), ...['lower', 'lower2', 'lower3'].flatMap((lane) => Object.values(score[lane] || {}))]
  .flat().filter((ev) => !ev.rest).length;

for (const demo of DEMOS) {
  test(`la demo ${demo.id} se ve entera sin Pro, igual que con Pro`, () => {
    const pro = model(4);
    const expected = IO.parseMusicXml(file(demo), pro, new DOMParser(), { demo: true });
    const free = model(2);
    const score = IO.parseMusicXml(file(demo), free, new DOMParser(), { demo: true });
    assert.equal(free.stavesOf(score), 3);
    assert.equal(free.partsCapOf(score), 3);
    assert.equal(free.partsCapOf({}), 2);
    assert.equal(notes(score), notes(expected));
    assert.equal(free.toMusicXml(score), pro.toMusicXml(expected));
    // La pagina de la demo no pasa por el importador: llega ya convertida.
    assert.equal(free.stavesOf(Object.assign(free.sanitize(expected), { demo: true })), 3);
  });
}

test('un archivo propio con mas voces que las visibles sin Pro se importa en un pentagrama, sin fallar ni perder voces', () => {
  const free = model(2);
  const note = (step, voice) => `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>4</duration><voice>${voice}</voice><type>whole</type></note>`;
  const xml = `<score-partwise><part-list><score-part id="P1"><part-name>x</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions></attributes>${['G', 'E', 'C'].map((step, i) => note(step, i + 1)).join('<backup><duration>4</duration></backup>')}</measure></part></score-partwise>`;
  const score = IO.parseMusicXml(xml, free, new DOMParser());
  assert.notEqual(free.instrumentOf(score), 'voices');
  assert.equal(score.rows[0][0].filter((ev) => !ev.rest).length, 3);
});
