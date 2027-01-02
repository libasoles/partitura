import { test, expect } from '@playwright/test';
import M from '../src/client/score-model.js';

test('the save status sits at the bottom of the corner, well apart from MIDI and errors above it', async ({ page }) => {
  const score = { ...M.emptyScore(), clef: 'treble', meter: '2/4' };
  score.rows[0][0] = [{ d: 'h', n: 38, v: 1, at: 0 }, { d: 'q', n: 38, v: 1, at: 48 }];
  await page.addInitScript((score) => localStorage.setItem('scoreEditor.tabs.v1', JSON.stringify({ active: 0, scores: [score] })), score);
  await page.goto('/es/');
  const errors = page.locator('#scoreProblemsDot'), midi = page.locator('#midiStatus'), status = page.locator('#saveStatus'), contact = page.locator('#contactLink');
  await expect(errors).toBeVisible();
  await expect(midi).toBeVisible();
  await page.locator('#scoreTitle').fill('Prueba');
  await expect(status).toHaveText('Guardado');
  const box = (one) => one.boundingBox();
  const [e, m, c, s] = [await box(errors), await box(midi), await box(contact), await box(status)];
  expect(e.y + e.height).toBeLessThanOrEqual(m.y);
  // Contact, right under MIDI, opens the repository issues in another tab.
  expect(m.y + m.height).toBeLessThanOrEqual(c.y);
  await expect(contact).toHaveText('Contacto');
  await expect(contact).toHaveAttribute('href', 'https://github.com/libasoles/partitura/issues');
  await expect(contact).toHaveAttribute('target', '_blank');
  expect(s.y - c.y - c.height).toBeGreaterThan(48);
  for (const one of [e, c, s]) expect(Math.abs(one.x + one.width - m.x - m.width)).toBeLessThan(1);
  const dots = await page.locator('.corner-dot').evaluateAll((list) => list.map((dot) => dot.offsetWidth + 'x' + dot.offsetHeight));
  expect(dots).toEqual(['8x8', '8x8']);

  // The word opens the list too.
  await errors.getByText('Errores').click();
  const drawer = page.locator('#scoreProblemsDrawer');
  await expect(drawer).toBeVisible();
  const d = await box(drawer);
  expect(d.y + d.height).toBeLessThanOrEqual(e.y);

  await page.locator('#scoreStage [id="e0-1"] .notehead').click();
  await page.keyboard.press('Delete');
  await expect(errors).toBeHidden();
  // Nothing else moves when the errors go away.
  expect(await box(midi)).toEqual(m);
  expect((await box(status)).y).toBe(s.y);
});
