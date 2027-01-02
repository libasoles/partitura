import { test, expect } from '@playwright/test';
import { asPro } from './pro.mjs';

async function open(page, url) {
  await page.goto(url);
  await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
  await page.waitForFunction(() => window.scoreEditor && document.querySelector('.score-doc-tab-input'));
}

async function threeTabs(page) {
  await page.locator('#scoreTitle').fill('Uno');
  for (const name of ['Dos', 'Tres']) {
    await page.locator('#scoreNewTab').click();
    await page.locator('#scoreTitle').fill(name);
  }
  await expect(page.locator('.score-doc-tab')).toHaveCount(3);
}

const tabs = (page) => page.locator('.score-doc-tab');
const item = (page, name) => page.locator('.score-tab-menu').getByRole('menuitem', { name, exact: true });

test('without a session a right click on a tab shows no menu of the site', async ({ page }) => {
  await open(page, '/es/');
  await page.locator('#scoreNewTab').click();
  await page.evaluate(() => window.addEventListener('contextmenu', (event) => { window.menuPrevented = event.defaultPrevented; }));
  await tabs(page).first().click({ button: 'right' });
  expect(await page.evaluate(() => window.menuPrevented)).toBe(false);
  await expect(page.locator('.score-tab-menu')).toHaveCount(0);
});

test('Pro: «Cerrar todas» leaves only "+" and keeps the scores', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await asPro(page);
  await open(page, '/es/');
  await threeTabs(page);
  await page.locator('.score-doc-tab-label', { hasText: 'Uno' }).click({ button: 'right' });
  await expect(page.locator('.score-tab-menu [role=menuitem]')).toHaveText(['Cerrar todas', 'Cerrar las demás']);
  await expect(page.locator('#scoreTitle')).toHaveValue('Tres'); // the right click does not open the tab
  await item(page, 'Cerrar todas').click();
  await expect(page.locator('.score-tab-menu')).toHaveCount(0);
  await expect(tabs(page)).toHaveCount(0);
  await expect(page.locator('#scoreNewTab')).toBeVisible();
  await expect(page.locator('#scoreStage')).toBeHidden();

  await page.locator('#siteMenuToggle').click();
  const listed = page.locator('#menuScores [role=menuitem]:not(#menuScoresMore)');
  await expect(listed).toHaveText(['Tres', 'Dos', 'Uno']);
  await listed.filter({ hasText: 'Dos' }).click();
  await expect(tabs(page)).toHaveCount(1);
  await expect(page.locator('#scoreTitle')).toHaveValue('Dos');
  await expect(page.locator('#scoreStage')).toBeVisible();
  expect(errors).toEqual([]);
});

test('Pro: «Cerrar las demás» keeps and opens the clicked tab, also after a reload', async ({ page }) => {
  await asPro(page);
  await open(page, '/es/');
  await threeTabs(page);
  await page.locator('.score-doc-tab-label', { hasText: 'Dos' }).click({ button: 'right' });
  await item(page, 'Cerrar las demás').click();
  await expect(tabs(page)).toHaveCount(1);
  await expect(page.locator('#scoreTitle')).toHaveValue('Dos');

  // On the only tab, over its title field, there are no others to close; Escape closes the menu.
  await page.locator('.score-doc-tab-input').click({ button: 'right' });
  await expect(item(page, 'Cerrar las demás')).toBeDisabled();
  await expect(item(page, 'Cerrar todas')).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(page.locator('.score-tab-menu')).toHaveCount(0);

  await page.waitForTimeout(500);
  await page.reload();
  await page.waitForFunction(() => window.scoreEditor && document.querySelector('.score-doc-tab-input'));
  await expect(tabs(page)).toHaveCount(1);
  await expect(page.locator('#scoreTitle')).toHaveValue('Dos');
  await page.locator('#siteMenuToggle').click();
  await expect(page.locator('#menuScores [role=menuitem]:not(#menuScoresMore)')).toHaveCount(3);
});

test('Pro: closing all with a demo open drops the demo; the keyboard works the menu', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await asPro(page);
  await open(page, '/es/demos/canto-en-la-rama/');
  await page.locator('.score-doc-tab-input').click({ button: 'right' });
  await page.keyboard.press('ArrowDown');
  await expect(item(page, 'Cerrar todas')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(tabs(page)).toHaveCount(0);
  await expect(page).not.toHaveURL(/demos/);
  await page.locator('#scoreNewTab').click();
  await expect(tabs(page)).toHaveCount(1);
  await expect(page.locator('#scoreStage')).toBeVisible();
  expect(errors).toEqual([]);
});
