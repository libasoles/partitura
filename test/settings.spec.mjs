import { test, expect } from '@playwright/test';
import { asPro } from './pro.mjs';

async function open(page, url = '/es/') {
  await page.goto(url);
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
}

for (const url of ['/es/?tools=voices,play', '/es/demos/canto-en-la-rama/']) {
  test(`${url}: URL tools start the library off but keep its setting available`, async ({ page }) => {
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.addInitScript(() => {
      localStorage.setItem('partitura.settings.v1', JSON.stringify({ patterns: true }));
    });
    await asPro(page);
    await page.goto(url);
    await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
    await expect(page.locator('.score-library')).toBeHidden();
    await page.locator('#scoreSettingsToggle').click();
    const library = page.getByRole('checkbox', { name: 'Biblioteca de patrones', exact: true });
    await expect(library).toHaveCount(1, { timeout: 1000 });
    await expect(library).toBeEnabled();
    await expect(library).not.toBeChecked();
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('partitura.settings.v1')).patterns)).toBe(true);
    await library.check();
    await expect(page.locator('.score-library')).toBeVisible();
    await library.uncheck();
    await expect(page.locator('.score-library')).toBeHidden();
  });
}

test('settings stay inside a short viewport and all options remain reachable by scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  await asPro(page);
  await open(page, '/es/');
  await page.locator('#scoreSettingsToggle').click();
  const popup = page.locator('#scoreSettingsPopup');
  await expect.poll(async () => {
    const box = await popup.boundingBox();
    return Math.abs(box.x + box.width - 1600);
  }).toBeLessThan(0.1);
  const category = (name) => popup.locator('.score-settings-category').filter({ has: page.getByRole('checkbox', { name, exact: true }) });
  const grid = await popup.locator('.score-settings-tools').boundingBox();
  let previousBottom = 0;
  for (const name of ['Repetición', 'Dinámica', 'Voces', 'Reproducción', 'Intervalos']) {
    const row = category(name);
    const box = await row.boundingBox();
    const label = await row.locator(':scope > .score-settings-check').boundingBox();
    const icons = await row.locator('.score-settings-icons').boundingBox();
    expect(box.width).toBe(grid.width);
    expect(box.y).toBeGreaterThanOrEqual(previousBottom);
    expect(icons.x).toBeGreaterThan(label.x + label.width);
    expect(icons.x + icons.width).toBeCloseTo(box.x + box.width, 1);
    expect(Math.abs(label.y + label.height / 2 - icons.y - icons.height / 2)).toBeLessThan(1);
    previousBottom = box.y + box.height;
  }
  const repeatIcons = await category('Repetición').locator('.score-settings-icon').evaluateAll((icons) => icons.map((el) => { const box = el.getBoundingClientRect(); return box.top + box.height / 2; }));
  expect(Math.max(...repeatIcons) - Math.min(...repeatIcons)).toBeLessThan(1);
  await expect(category('Intervalos').locator('svg path')).toHaveAttribute('d', 'm6 4 5.765 15.835a.25.25 0 00.47 0L18 4');
  await page.setViewportSize({ width: 1600, height: 360 });
  await expect.poll(async () => {
    const box = await popup.boundingBox();
    return box.y === 0 && box.y + box.height === 360 && box.x + box.width === 1600;
  }).toBe(true);
  const content = popup.locator('.score-settings-content');
  expect(await content.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  await content.hover();
  await page.mouse.wheel(0, 1000);
  await expect.poll(() => content.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  const library = popup.getByRole('checkbox', { name: 'Biblioteca de patrones', exact: true });
  const libraryBox = await library.boundingBox();
  const popupBox = await popup.boundingBox();
  expect(libraryBox.y).toBeGreaterThan(popupBox.y);
  expect(libraryBox.y + libraryBox.height).toBeLessThan(popupBox.y + popupBox.height);
  await library.check();
  await expect(page.locator('.score-library')).toBeVisible();
  const intervals = popup.getByRole('checkbox', { name: 'Intervalos', exact: true });
  const modes = popup.getByRole('radiogroup', { name: 'Intervalos', exact: true });
  await expect(modes).toBeHidden();
  await intervals.check();
  await expect(modes).toBeVisible();
  await expect(modes.getByRole('radio').first()).toHaveAccessibleName('En relación al bajo');
  await expect(modes.getByRole('radio').first()).toBeChecked();
  const labelBox = await category('Intervalos').locator(':scope > .score-settings-check').boundingBox();
  const modesBox = await modes.boundingBox();
  expect(modesBox.y).toBeGreaterThanOrEqual(labelBox.y + labelBox.height);
  await intervals.uncheck();
  await expect(modes).toBeHidden();
  await intervals.check();
  await page.evaluate(() => window.ScoreStore.flush());
  await page.reload();
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  await page.locator('#scoreSettingsToggle').click();
  await expect(intervals).toBeChecked();
  await popup.getByRole('button', { name: 'Cerrar ajustes' }).click();
  await expect(popup).not.toBeVisible();
  await expect(page.locator('#scoreSettingsToggle')).toBeFocused();
});

test('the library is offered on any window width and the settings close with Escape', async ({ page }) => {
  await asPro(page);
  await open(page, '/es/');
  await page.locator('#scoreSettingsToggle').click();
  const popup = page.locator('#scoreSettingsPopup');
  const library = popup.getByRole('checkbox', { name: 'Biblioteca de patrones', exact: true });
  await library.scrollIntoViewIfNeeded();
  await expect(library).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(popup).not.toBeVisible();
});
