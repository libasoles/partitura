import { test, expect } from '@playwright/test';

async function guitar(page) {
  await page.goto('/es/');
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  await page.locator('#scoreSettingsToggle').click();
  await page.locator('#scoreSettingsPopup').getByRole('group', { name: 'Instrumento' }).locator('label').filter({ hasText: 'Guitarra' }).click();
  await page.keyboard.press('Escape');
}

// La herramienta Am de la paleta, colocada sobre el primer compas, abre el campo del nombre.
async function writeChord(page, name) {
  await page.locator('[data-tool="chord"]').click({ position: { x: 5, y: 5 } });
  const lines = page.locator('#scoreStage g.measure').first().locator(':scope > g.staff > path');
  const staff = await lines.first().boundingBox();
  const middle = await lines.nth(2).boundingBox();
  await page.mouse.click(middle.x + 200, middle.y);
  await page.locator('.score-chord-draft').fill(name);
  await page.locator('.score-chord-draft').press('Enter');
  return staff;
}

test('a name without fingering opens a search: solfege and any case find the chord, and picking one renames it', async ({ page }) => {
  await guitar(page);
  await writeChord(page, 'Qx');
  await page.locator('.score-chord-trigger').click();
  const popup = page.locator('#scoreChordPopup');
  await expect(popup.getByText('No hay digitación para este acorde')).toBeVisible();
  const field = popup.getByRole('searchbox');
  await expect(field).toHaveValue('Qx');
  await field.fill('si');
  const first = popup.locator('.score-chord-results button').first();
  await expect(first).toContainText('B');
  await expect(popup.getByText('No hay digitación para este acorde')).toBeHidden();
  await expect(popup.locator('.score-chord-results button', { hasText: 'Em(add9)' })).toHaveCount(0);
  await first.click();
  expect(await page.evaluate(() => window.scoreEditor.score.chords)).toEqual({ 0: [{ at: 0, name: 'B' }] });
  await expect(popup.locator('.score-chord-picture svg.chord-diagram')).toBeVisible();
  await expect(popup.getByRole('searchbox')).toBeHidden();
});

test('a click outside the chord popup closes it', async ({ page }) => {
  await guitar(page);
  const staff = await writeChord(page, 'Am7');
  const popup = page.locator('#scoreChordPopup');
  const trigger = page.locator('.score-chord-trigger');

  await trigger.click();
  await expect(popup).toBeVisible();
  await page.mouse.click(staff.x + staff.width * 0.8, staff.y + 8); // sobre el pentagrama
  await expect(popup).toBeHidden();

  await trigger.click();
  await expect(popup).toBeVisible();
  await page.mouse.click(5, 500); // fuera del editor
  await expect(popup).toBeHidden();
});
