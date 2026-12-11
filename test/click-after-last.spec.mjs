import { test, expect } from '@playwright/test';

// Un clic a la derecha de la ultima figura de un compas lleno escribe DESPUES de ella: los huecos previos se compactan
// (`closeGaps`) para hacerle lugar. La biseccion de `clickTime` la mandaba antes de la ultima figura.
test('una corchea escrita a la derecha de la ultima nota queda despues, compactando los huecos', async ({ page }) => {
  await page.goto('/es/');
  await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => window.scoreEditor.apply({ meter: '6/8', clef: 'treble', fifths: 0, rows: [[[{ d: 'e', n: 37, at: 0 }, { d: 'e', n: 36, at: 12 }, { d: 'e', n: 37, at: 60 }], [], [], []]] }));
  const staff = await page.locator('#scoreStage g.measure').first().locator(':scope > g.staff > path').nth(2).boundingBox();
  const last = await page.locator('[id="e0-2"] .notehead').boundingBox();
  await page.locator('#scoreStage').focus();
  await page.keyboard.press('3');
  await page.mouse.click(last.x + last.width / 2 + staff.width * 0.05, staff.y - 6);
  const notes = await page.evaluate(() => window.scoreEditor.score.rows[0][0].map((e) => ({ n: e.n, at: e.at })));
  expect(notes).toHaveLength(4);
  const newest = notes.find((e) => e.n !== 37 && e.n !== 36);
  const lastA = notes.filter((e) => e.n === 37).pop();
  expect(newest.at).toBeGreaterThan(lastA.at);
  expect(newest.at).toBe(60);
});
