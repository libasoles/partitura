import { test, expect } from '@playwright/test';
import M from '../src/client/score-model.js';

test('the corner stacks MIDI, errors and the save status; without errors the status takes their place', async ({ page }) => {
  const score = { ...M.emptyScore(), clef: 'treble', meter: '2/4' };
  score.rows[0][0] = [{ d: 'h', n: 38, v: 1, at: 0 }, { d: 'q', n: 38, v: 1, at: 48 }];
  await page.addInitScript((score) => localStorage.setItem('scoreEditor.tabs.v1', JSON.stringify({ active: 0, scores: [score] })), score);
  await page.goto('/es/');
  const errors = page.locator('#scoreProblemsDot'), midi = page.locator('#midiStatus'), status = page.locator('#saveStatus');
  await expect(errors).toBeVisible();
  await expect(midi).toBeVisible();
  await page.locator('#scoreTitle').fill('Prueba');
  await expect(status).toHaveText('Guardado');
  const box = (one) => one.boundingBox();
  let [e, m, s] = [await box(errors), await box(midi), await box(status)];
  expect(e.y + e.height).toBeLessThanOrEqual(m.y);
  expect(s.y + s.height).toBeLessThanOrEqual(e.y);
  for (const one of [e, s]) expect(Math.abs(one.x + one.width - m.x - m.width)).toBeLessThan(1);
  const dots = await page.locator('.corner-dot').evaluateAll((list) => list.map((dot) => dot.offsetWidth + 'x' + dot.offsetHeight));
  expect(dots).toEqual(['8x8', '8x8']);

  // The word opens the list too.
  await errors.getByText('Errores').click();
  const drawer = page.locator('#scoreProblemsDrawer');
  await expect(drawer).toBeVisible();
  const d = await box(drawer);
  expect(d.y + d.height).toBeLessThanOrEqual(s.y);

  await page.locator('#scoreStage [id="e0-1"] .notehead').click();
  await page.keyboard.press('Delete');
  await expect(errors).toBeHidden();
  s = await box(status);
  expect(m.y - s.y - s.height).toBeLessThan(5);
});
