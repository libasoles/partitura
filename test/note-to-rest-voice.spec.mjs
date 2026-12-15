import { test, expect } from '@playwright/test';
import M from '../src/client/score-model.js';

// La nota aguda de un acorde de la voz 1 pasa a silencio con E: el silencio sigue en la voz 1 y la nota
// que quedaba del acorde baja a otra voz, sin mover las demas.
test('converting the top note of a chord to a rest keeps the rest in its voice', async ({ page }) => {
  const score = { ...M.emptyScore(), instrument: 'guitar', clef: 'guitar' };
  score.rows[0][0] = [
    { d: 'e', n: 45, at: 0, v: 1 }, { d: 'e', n: 36, at: 0, v: 1 },
    { d: 'e', n: 45, at: 12, v: 1 }, { d: 'e', n: 51, at: 24, v: 1 },
    { d: 'q', n: 40, at: 24, v: 2 },
    { d: 'e', n: 45, at: 60, v: 1 }, { d: 'q', n: 51, at: 72, v: 1 }, { d: 'q', n: 43, at: 72, v: 2 },
  ];
  await page.addInitScript(score => {
    localStorage.setItem('scoreEditor.tabs.v1', JSON.stringify({ active: 0, scores: [score] }));
  }, score);
  await page.goto('/es/');
  const head = page.locator('[id="e0-0"] .notehead');
  await expect(head).toBeVisible();
  await head.click();
  await page.keyboard.press('e');
  const measure = await page.evaluate(() => window.scoreEditor.score.rows[0][0]);
  const voiceOf = (match) => M.voices(measure).findIndex((voice) => voice.groups.some((g) => g.indices.some((i) => match(measure[i])))) + 1;
  expect(voiceOf((ev) => ev.rest && ev.at === 0)).toBe(1);
  expect(voiceOf((ev) => ev.n === 36)).toBe(2);
  expect(voiceOf((ev) => ev.n === 51 && ev.at === 24)).toBe(1);
  expect(voiceOf((ev) => ev.n === 40)).toBe(2);
  expect(measure.map((ev) => ev.at).sort((a, b) => a - b)).toEqual([0, 0, 12, 24, 24, 60, 72, 72]);
});
