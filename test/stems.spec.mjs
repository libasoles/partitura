import { test, expect } from '@playwright/test';

// Is the stem drawn above the notehead? (Verovio draws it from the head up or down.)
const stemUp = (page, id) => page.evaluate((id) => {
  const note = document.getElementById(id);
  const stem = note.querySelector('.stem path').getBBox();
  const head = note.querySelector('.notehead').getBBox();
  return stem.y + stem.height / 2 < head.y + head.height / 2;
}, id);

test('Option/Alt + up/down arrows set the stem direction of the selected notes', async ({ page }) => {
  await page.goto('/es/');
  // El pentagrama del servidor ya se ve antes de que arranque el editor.
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  await page.waitForFunction(() => window.scoreEditor);
  await page.evaluate(() => {
    const score = window.scoreEditor.score;
    // A low note points up and a high one points down by default.
    score.rows = [[[{ d: 'q', n: 29, at: 0 }, { d: 'q', n: 44, at: 24 }, { d: 'q', rest: true, at: 48 }]]];
    window.scoreEditor.render();
  });
  expect(await stemUp(page, 'e0-0')).toBe(true);
  expect(await stemUp(page, 'e0-1')).toBe(false);

  await page.locator('#e0-0 .notehead').click();
  await page.locator('#e0-1 .notehead').click({ modifiers: ['Shift'] });
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(() => page.evaluate(() => window.scoreEditor.score.rows[0][0].map((ev) => ev.stem ?? null))).toEqual(['down', 'down', null]);
  // Pitch stays.
  expect(await page.evaluate(() => window.scoreEditor.score.rows[0][0].map((ev) => ev.n ?? null))).toEqual([29, 44, null]);
  expect(await stemUp(page, 'e0-0')).toBe(false);
  expect(await stemUp(page, 'e0-1')).toBe(false);

  await page.keyboard.press('Alt+ArrowUp');
  await expect.poll(() => stemUp(page, 'e0-1')).toBe(true);
  expect(await stemUp(page, 'e0-0')).toBe(true);

  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => page.evaluate(() => window.scoreEditor.score.rows[0][0][1].stem)).toBe('down');
});
