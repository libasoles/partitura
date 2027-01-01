// The download button of the right sidebar: between duplicate and share, with the same exports as the menu.
import { test, expect } from '@playwright/test';
import { asPro } from './pro.mjs';

const ready = (page) => page.locator('#scoreStage:not([aria-busy="true"]) g.measure').first().waitFor();

test('without a session it downloads the three formats', async ({ page }) => {
  await page.goto('/es/');
  await ready(page);
  await page.locator('#scoreTitle').fill('Mi partitura');
  const button = page.locator('#scoreBarlines > #scoreDownload');
  const popup = page.locator('#downloadPopup');
  for (const [name, extension] of [['PDF', 'pdf'], ['MusicXML', 'musicxml'], ['MIDI', 'mid']]) {
    await button.click();
    await expect(popup).toBeInViewport({ ratio: 1 });
    const pending = page.waitForEvent('download');
    await popup.getByRole('button', { name }).click();
    expect((await pending).suggestedFilename()).toBe(`Mi partitura.${extension}`);
    await expect(popup).toBeHidden();
  }
  // The button closes its own popup.
  await button.click();
  await expect(popup).toBeVisible();
  await button.click();
  await expect(popup).toBeHidden();
});

test('it sits between duplicate and share', async ({ page }) => {
  await asPro(page);
  await page.goto('/es/');
  await ready(page);
  await expect(page.locator('#scoreDownload')).toBeVisible();
  const ids = await page.locator('#scoreBarlines > button').evaluateAll((all) => all.map((one) => one.id));
  const at = ids.indexOf('scoreDuplicate');
  expect(ids.slice(at, at + 3)).toEqual(['scoreDuplicate', 'scoreDownload', 'scoreShare']);
});

test('a demo can be downloaded too', async ({ page }) => {
  await page.goto('/es/demos/canto-en-la-rama/');
  await expect(page.locator('#scoreDownload')).toBeVisible();
});
