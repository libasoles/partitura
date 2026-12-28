import { test, expect } from '@playwright/test';

// Con una figura en mano, un clic cerca de una nota (a una tercera) escribe la nota nueva en el acorde:
// no selecciona la existente ni deja figuras fantasma de la herramienta.
test('con una nota en mano, un clic a una tercera de otra nota agrega la nota al acorde', async ({ page }) => {
  await page.goto('/es/');
  await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => window.scoreEditor.apply({ meter: '4/4', clef: 'treble', fifths: 0, rows: [[[{ d: 'q', n: 35, at: 0 }], [], [], []]] }));
  await page.locator('#scoreStage').focus();
  await page.keyboard.press('4');
  await page.locator('[id="e0-0"] .notehead').scrollIntoViewIfNeeded();
  const head = await page.locator('[id="e0-0"] .notehead').boundingBox();
  const cx = head.x + head.width / 2, cy = head.y + head.height / 2;
  await page.mouse.move(cx + 40, cy - 40);
  await page.mouse.move(cx, cy - head.height);
  await page.mouse.down();
  await page.mouse.up();
  const notes = await page.evaluate(() => window.scoreEditor.score.rows[0][0].map((e) => e.n).sort());
  expect(notes).toEqual([35, 37]);
  await page.mouse.move(cx + 300, cy + 200);
  await expect(page.locator('.score-ghost')).toHaveCount(1); // solo el cursor de la herramienta
  await page.mouse.move(5, 5);
  await expect(page.locator('.score-ghost')).toHaveCount(0);
});

// Si un pointerup no llega (menu contextual, soltar fuera), el arrastre no puede dejar una figura fantasma en pantalla.
test('un pointerup perdido no deja figuras fantasma', async ({ page }) => {
  await page.goto('/es/');
  await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
  await page.evaluate(() => localStorage.clear());
  await page.evaluate(() => window.scoreEditor.apply({ meter: '4/4', clef: 'treble', fifths: 0, rows: [[[{ d: 'q', n: 35, at: 0 }, { d: 'q', n: 37, at: 24 }], [], [], []]] }));
  await page.locator('#scoreStage').focus();
  await page.keyboard.press('4');
  await page.locator('[id="e0-0"] .notehead').scrollIntoViewIfNeeded();
  const head = await page.locator('[id="e0-0"] .notehead').boundingBox();
  const cx = head.x + head.width / 2, cy = head.y + head.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 10, cy - 12, { steps: 4 });
  await page.evaluate(() => { window.__swallow = (e) => e.stopImmediatePropagation(); window.addEventListener('pointerup', window.__swallow, true); });
  await page.mouse.up();
  await page.evaluate(() => window.removeEventListener('pointerup', window.__swallow, true));
  await page.mouse.move(cx + 120, cy - 20, { steps: 4 });
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.move(2, 2, { steps: 5 });
  await expect(page.locator('.score-ghost')).toHaveCount(0);
});
