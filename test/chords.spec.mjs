import { test, expect } from '@playwright/test';

async function guitar(page) {
  await page.goto('/es/');
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  await page.locator('#scoreSettingsToggle').click();
  await page.locator('#scoreSettingsPopup').getByRole('group', { name: 'Instrumento' }).getByRole('radio', { name: 'Guitarra' }).check({ force: true });
  await page.keyboard.press('Escape');
}

// Punto sobre el pentagrama, a `spaces` espacios por encima de la primera linea del primer compas.
async function above(page, spaces, dx = 0) {
  const staff = await page.locator('#scoreStage g.measure').first().locator(':scope > g.staff > path').first().boundingBox();
  const second = await page.locator('#scoreStage g.measure').first().locator(':scope > g.staff > path').nth(1).boundingBox();
  const space = second.y - staff.y;
  return { x: staff.x + staff.width / 2 + dx, y: staff.y - spaces * space };
}

test('only the guitar palette tool starts a new chord name', async ({ page }) => {
  await page.goto('/es/');
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  await expect(page.locator('[data-tool="chord"]')).toBeHidden();
  await guitar(page);
  await expect(page.locator('[data-tool="chord"]')).toBeVisible();

  // La zona superior no ofrece acordes ni abre el campo sin usar Am.
  const point = await above(page, 4.5);
  await page.mouse.move(point.x, point.y);
  await expect(page.locator('.score-chord-zone')).toBeHidden();
  await page.mouse.click(point.x, point.y);
  await expect(page.locator('.score-chord-draft')).toHaveCount(0);
  expect(await page.evaluate(() => window.scoreEditor.score.chords)).toBeUndefined();

  await page.locator('[data-tool="chord"]').click({ position: { x: 5, y: 5 } });
  const staff = await page.locator('#scoreStage g.measure').first().locator(':scope > g.staff > path').nth(2).boundingBox();
  await page.mouse.click(staff.x + 200, staff.y);
  const draft = page.locator('.score-chord-draft');
  await expect(draft).toBeFocused();
  await draft.fill('Am7');
  await draft.press('Enter');
  expect(await page.evaluate(() => window.scoreEditor.score.chords)).toEqual({ 0: [{ at: 0, name: 'Am7' }] });
  const trigger = page.locator('.score-chord-trigger');
  await expect(trigger).toHaveCount(1);
  await expect(page.locator('#scoreStage g.dir').first()).toContainText('Am7');
  await page.screenshot({ path: 'test-results/chord-written.png' });

  // Click sobre el nombre: popup anclado con la digitacion y selectores de variante.
  await trigger.click();
  const popup = page.locator('#scoreChordPopup');
  await expect(popup).toBeVisible();
  await expect(popup.locator('svg.chord-diagram')).toBeVisible();
  await expect(popup.getByLabel('Nombre del acorde')).toHaveCount(0);
  await expect(popup.getByRole('button', { name: 'Quitar acorde' })).toHaveCount(0);
  const first = await popup.locator('svg.chord-diagram').innerHTML();
  await page.screenshot({ path: 'test-results/chord-popup.png' });
  await expect(popup.getByText('Variante 1 de')).toBeVisible();
  await popup.getByRole('button', { name: 'Variante siguiente' }).click();
  await expect(popup.getByText('Variante 2 de')).toBeVisible();
  expect(await popup.locator('svg.chord-diagram').innerHTML()).not.toBe(first);
  expect(await page.evaluate(() => window.scoreEditor.score.chords[0][0].variant)).toBe(1);

  // El nombre ya escrito queda sobre el pentagrama.
  const written = await trigger.boundingBox();
  expect(written.y + written.height).toBeLessThan(point.y + 12);

  // Doble clic renombra; Suprimir quita.
  await trigger.dblclick();
  const edit = page.locator('.score-chord-draft');
  await expect(edit).toHaveValue('Am7');
  await edit.fill('G');
  await edit.press('Enter');
  expect(await page.evaluate(() => window.scoreEditor.score.chords[0][0])).toEqual({ at: 0, name: 'G' });
  await page.locator('.score-chord-trigger').focus();
  await page.keyboard.press('Delete');
  expect(await page.evaluate(() => window.scoreEditor.score.chords)).toBeUndefined();
  await expect(page.locator('.score-chord-trigger')).toHaveCount(0);
});

test('the palette button places a chord on a dropped note column and Escape cancels the draft', async ({ page }) => {
  await guitar(page);
  await page.locator('[data-tool="chord"]').click({ position: { x: 5, y: 5 } });
  const staff = await page.locator('#scoreStage g.measure').first().locator(':scope > g.staff > path').nth(2).boundingBox();
  await page.mouse.click(staff.x + 200, staff.y);
  const draft = page.locator('.score-chord-draft');
  await expect(draft).toBeFocused();
  await draft.press('Escape');
  await expect(draft).toHaveCount(0);
  expect(await page.evaluate(() => window.scoreEditor.score.chords)).toBeUndefined();
});

test('renaming a chord writes over the drawn name without any shift', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('scoreEditor.tabs.v1', JSON.stringify({ active: 0, scores: [{
      instrument: 'guitar', meter: '4/4', clef: 'treble', fifths: 0,
      rows: [[[{ d: 'w', n: 32, v: 1, at: 0 }]]], chords: { 0: [{ at: 0, name: 'Bb6' }] },
    }] }));
  });
  await page.goto('/es/');
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  const dir = page.locator('#scoreStage g.dir').first();
  const before = await dir.boundingBox();
  await page.screenshot({ path: 'test-results/chord-rename-before.png', clip: { x: before.x - 30, y: before.y - 20, width: 110, height: 60 } });

  await page.locator('.score-chord-trigger').dblclick();
  const draft = page.locator('.score-chord-draft');
  await expect(draft).toBeFocused();
  await expect(dir).toBeHidden();
  await draft.press('End');
  await page.screenshot({ path: 'test-results/chord-rename-during.png', clip: { x: before.x - 30, y: before.y - 20, width: 110, height: 60 } });
  // El campo cubre el nombre dibujado: mismo inicio y misma altura, y sin popup encima.
  const gap = await page.evaluate(() => {
    const box = document.querySelector('#scoreStage g.dir').getBoundingClientRect();
    const input = document.querySelector('.score-chord-draft'), style = getComputedStyle(input), rect = input.getBoundingClientRect();
    return { x: rect.x + parseFloat(style.paddingLeft) - box.x, y: rect.y + parseFloat(style.lineHeight) / 2 - (box.y + box.height / 2), popup: document.querySelector('#scoreChordPopup').matches(':popover-open') };
  });
  expect(Math.abs(gap.x)).toBeLessThan(1);
  expect(Math.abs(gap.y)).toBeLessThan(1);
  expect(gap.popup).toBe(false);

  await draft.press('Escape');
  await expect(dir).toBeVisible();
});
