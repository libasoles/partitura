import { test, expect } from '@playwright/test';

// Demos are never stored, but the tempo picked for each one is remembered in localStorage.
async function ready(page, url) {
  await page.goto(url);
  await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
  await page.waitForFunction(() => window.scoreEditor);
}

test('the tempo chosen for a demo comes back when it opens again', async ({ page }) => {
  await ready(page, '/es/demos/canto-en-la-rama/');
  const original = await page.evaluate(() => window.scoreEditor.score.tempo ?? null);
  const chosen = original === 90 ? 100 : 90;
  await page.locator('#scoreSettingsToggle').click();
  await page.locator('#scoreSettingsPopup').getByRole('slider', { name: /^Tempo/ }).fill(String(chosen));
  expect(await page.evaluate(() => window.scoreEditor.score.tempo)).toBe(chosen);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('partitura.settings.v1')).demoTempos)).toEqual({ 'canto-en-la-rama': chosen });

  await ready(page, '/es/demos/canto-en-la-rama/');
  expect(await page.evaluate(() => window.scoreEditor.score.tempo)).toBe(chosen);
  await expect(page.locator('#scoreStage svg.definition-scale g.tempo')).toContainText(String(chosen));

  // Going back to the demo's own tempo forgets the entry.
  await page.locator('#scoreSettingsToggle').click();
  const popup = page.locator('#scoreSettingsPopup');
  if (original === null) await popup.getByRole('checkbox', { name: 'Sin indicación' }).check();
  else await popup.getByRole('slider', { name: /^Tempo/ }).fill(String(original));
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('partitura.settings.v1')).demoTempos)).toEqual({});
});
