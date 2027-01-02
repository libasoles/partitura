import { test, expect } from '@playwright/test';

// Criterio de aceptación: una nota nueva se dibuja lo más cerca posible de donde se hizo clic, sea cual sea su figura.
// Teclas de las herramientas: 1 fusa, 2 semicorchea, 3 corchea, 4 negra, 5 blanca.
async function open(page) {
  await page.goto('/es/');
  // El pentagrama del servidor ya se ve antes de que arranque el editor.
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  await expect(page.locator('#scoreStage g.measure').first()).toBeVisible();
  await page.evaluate(() => localStorage.clear());
}

const line = (page, mi) => page.locator('#scoreStage g.measure').nth(mi).locator(':scope > g.staff > path').nth(2).boundingBox();
const heads = (page) => page.evaluate(() => [...document.querySelectorAll('#scoreStage g.note .notehead')].map((n) => {
  const r = n.getBoundingClientRect();
  return (r.left + r.right) / 2;
}).sort((a, b) => a - b));

for (const [name, tool] of Object.entries({ blanca: '5', negra: '4', corchea: '3', semicorchea: '2', fusa: '1' })) {
  test(`la primera nota de un compás (${name}) se dibuja donde se hizo clic`, async ({ page }) => {
    await open(page);
    for (const fraction of [0.15, 0.3, 0.5, 0.7]) {
      const staff = await line(page, 1);
      await page.locator('#scoreStage').focus();
      await page.keyboard.press(tool);
      const x = staff.x + staff.width * fraction;
      await page.mouse.click(x, staff.y);
      await expect(page.locator('#scoreStage g.note')).toHaveCount(1);
      const [drawn] = await heads(page);
      // Una blanca no cabe a partir de la mitad: queda en el último lugar que entra.
      if (!(name === 'blanca' && fraction > 0.5)) expect.soft(Math.abs(drawn - x), `${name} en ${fraction}`).toBeLessThan(staff.width / 24);
      await page.keyboard.press('Escape');
      await page.keyboard.press('ControlOrMeta+z');
      await expect(page.locator('#scoreStage g.note')).toHaveCount(0);
    }
  });
}

test('una segunda y una tercera corchea se dibujan donde se hizo clic y no mueven las anteriores', async ({ page }) => {
  await open(page);
  const staff = await line(page, 1);
  await page.locator('#scoreStage').focus();
  await page.keyboard.press('3');
  const clicks = [0.2, 0.75, 0.45].map((fraction) => staff.x + staff.width * fraction);
  for (let i = 0; i < clicks.length; i += 1) {
    await page.mouse.click(clicks[i], staff.y);
    await expect(page.locator('#scoreStage g.note')).toHaveCount(i + 1);
    const expected = clicks.slice(0, i + 1).sort((a, b) => a - b);
    (await heads(page)).forEach((x, k) => expect(Math.abs(x - expected[k])).toBeLessThan(staff.width / 24));
  }
});

test('las barras siguen a sus plicas y las cabezas de un grupo de semicorcheas no se pisan', async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const note = (d, n, at) => ({ d, n, at });
    window.scoreEditor.apply({ rows: [[[], [note('s', 30, 0), note('s', 33, 6), note('e', 36, 12)], [], []]] });
  });
  await expect(page.locator('#scoreStage g.beam g.note')).toHaveCount(3);
  const { stems, beam, boxes } = await page.evaluate(() => {
    const rect = (node) => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
    const group = document.querySelector('#scoreStage g.beam');
    return {
      stems: [...group.querySelectorAll('.stem path')].map(rect),
      beam: rect(group.querySelector(':scope > polygon')),
      boxes: [...group.querySelectorAll('.notehead')].map(rect),
    };
  });
  expect(Math.abs(beam.left - stems[0].left)).toBeLessThan(2);
  expect(Math.abs(beam.right - stems[2].right)).toBeLessThan(2);
  // La plica del medio llega a la barra: su punta cae dentro de ella.
  expect(stems[1].top).toBeGreaterThan(beam.top - 1);
  expect(stems[1].top).toBeLessThan(beam.bottom + 1);
  boxes.slice(1).forEach((box, i) => expect(box.left).toBeGreaterThan(boxes[i].right));
});

test('un acorde se dibuja en la misma x que una nota sola en ese tiempo', async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.scoreEditor.apply({ rows: [[[], [{ d: 'q', n: 30, at: 48, v: 1 }, { d: 'q', n: 32, at: 48, v: 1 }], [], []]] }));
  await expect(page.locator('#scoreStage g.chord')).toHaveCount(1);
  const [chord] = await heads(page);
  await page.evaluate(() => window.scoreEditor.apply({ rows: [[[], [{ d: 'q', n: 30, at: 48 }], [], []]] }));
  await expect(page.locator('#scoreStage g.chord')).toHaveCount(0);
  const [single] = await heads(page);
  expect(Math.abs(chord - single)).toBeLessThan(2);
});

test('un silencio de corchea entre dos notas no se pisa con ellas', async ({ page }) => {
  await open(page);
  await page.evaluate(() => window.scoreEditor.apply({ rows: [[[], [{ d: 'e', n: 30, at: 0 }, { d: 'e', rest: true, at: 12 }, { d: 's', n: 36, at: 24 }], [], []]] }));
  await expect(page.locator('#scoreStage g.rest')).toHaveCount(1);
  const rest = await page.locator('#scoreStage g.rest').boundingBox();
  const [before, after] = await page.evaluate(() => [...document.querySelectorAll('#scoreStage g.note')].map((n) => { const r = n.getBoundingClientRect(); return { left: r.left, right: r.right }; }));
  expect(before.right).toBeLessThan(rest.x);
  expect(after.left).toBeGreaterThan(rest.x + rest.width);
});
