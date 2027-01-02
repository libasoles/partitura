import { test, expect } from '@playwright/test';
import { asPro } from './pro.mjs';

async function open(page, url) {
  await page.goto(url);
  await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
  await page.waitForFunction(() => window.scoreEditor && document.querySelector('.score-doc-tab-input'));
}

test('Pro: the menu lists 7 scores and a drawer holds them all, in folders moved by drag and drop', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await asPro(page);
  await open(page, '/es/');
  await page.locator('#scoreTitle').fill('S1');
  for (let n = 2; n <= 9; n += 1) {
    await page.locator('#scoreNewTab').click();
    await page.locator('#scoreTitle').fill(`S${n}`);
  }

  await page.locator('#siteMenuToggle').click();
  await expect(page.locator('#menuScores [role=menuitem]:not(#menuScoresMore)')).toHaveCount(7);
  await page.locator('#menuScoresMore').click();
  const drawer = page.locator('.scores-drawer');
  await expect(drawer).toBeVisible();
  await expect(drawer.locator('.scores-drawer-score')).toHaveCount(9);
  // The hint sits at the foot of the drawer, below the list.
  await expect.poll(() => drawer.locator('.scores-drawer-hint').evaluate((node) => {
    const box = node.getBoundingClientRect(), panel = node.parentElement.getBoundingClientRect();
    return Math.round(panel.bottom - box.bottom) === 0 && box.top >= node.previousElementSibling.getBoundingClientRect().bottom;
  })).toBe(true);

  // New folder: starts in rename mode.
  await drawer.getByRole('button', { name: 'Nueva carpeta' }).click();
  await page.keyboard.type('Coros');
  await page.keyboard.press('Enter');
  const folder = drawer.locator('.scores-drawer-folder');
  await expect(folder.locator('.scores-drawer-folder-toggle .scores-drawer-name')).toHaveText('Coros');

  await drawer.locator('.scores-drawer-score', { hasText: 'S2' }).dragTo(folder);
  await expect(folder.locator('.scores-drawer-score')).toHaveText(['S2']);
  await expect(drawer.locator('.scores-drawer-root .scores-drawer-score')).toHaveCount(8);

  // Back to the root, then the folder survives a reload with its score.
  await drawer.locator('.scores-drawer-score', { hasText: 'S2' }).dragTo(drawer.locator('.scores-drawer-root'));
  await expect(folder.locator('.scores-drawer-score')).toHaveCount(0);
  await drawer.locator('.scores-drawer-score', { hasText: 'S3' }).dragTo(folder);
  await page.waitForTimeout(500);
  await page.reload();
  await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
  await page.waitForFunction(() => window.scoreEditor && document.querySelector('.score-doc-tab-input'));
  await page.locator('#siteMenuToggle').click();
  await page.locator('#menuScoresMore').click();
  await expect(page.locator('.scores-drawer .scores-drawer-folder .scores-drawer-score')).toHaveText(['S3']);

  // Opening a score from the drawer keeps it open; deleting the folder keeps the scores.
  await page.locator('.scores-drawer-score', { hasText: 'S5' }).locator('.scores-drawer-open').click();
  await expect(drawer).toBeVisible();
  await expect(page.locator('#scoreTitle')).toHaveValue('S5');
  await expect(drawer.locator('.scores-drawer-open[aria-current]')).toHaveText('S5');
  await drawer.getByRole('button', { name: /Eliminar carpeta/ }).click();
  await expect(drawer.locator('.scores-drawer-folder')).toHaveCount(0);
  await expect(drawer.locator('.scores-drawer-score')).toHaveCount(9);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  expect(errors).toEqual([]);
});

test('closing the scores drawer restores page interaction', async ({ page }) => {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await asPro(page);
  await open(page, '/es/');
  await page.locator('#siteMenuToggle').click();
  await page.locator('#menuScoresMore').click();
  await page.waitForTimeout(500);
  await page.locator('.scores-drawer-close').click();
  await expect(page.locator('.scores-drawer')).toBeHidden({ timeout: 2000 });
  await page.locator('#siteMenuToggle').click({ timeout: 2000 });
  await expect(page.locator('#siteMenuToggle')).toHaveAttribute('aria-expanded', 'true');
  expect(errors).toEqual([]);
});

test('Pro: a tab on the left edge opens the scores drawer, with the same header as the pattern library', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('partitura.settings.v1', JSON.stringify({ patterns: true })));
  await asPro(page);
  await open(page, '/es/');
  const scores = page.getByRole('button', { name: 'Partituras', exact: true });
  const patterns = page.locator('.score-library-handle');
  expect((await patterns.boundingBox()).y).toBeGreaterThan((await scores.boundingBox()).y + (await scores.boundingBox()).height);
  const look = (selector) => page.locator(selector).evaluate((el) => {
    const title = el.querySelector('.drawer-title'), close = el.querySelector('.drawer-tools + .drawer-tool svg'), style = getComputedStyle(title);
    return [style.fontFamily, style.fontSize, close.getBoundingClientRect().width, el.getBoundingClientRect().width];
  });
  await scores.click();
  await page.waitForTimeout(400);
  const first = await look('.scores-drawer-panel');
  expect(first[0]).toContain('Special Elite');
  await page.locator('.scores-drawer-close').click();
  await expect(page.locator('.scores-drawer')).toBeHidden();
  await patterns.click();
  await page.waitForTimeout(400);
  expect(await look('.score-library')).toEqual(first);
});

test('Pro: a folder dragged onto the editor opens all its scores, collapsed or not', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await asPro(page);
  await open(page, '/es/');
  await page.locator('#scoreTitle').fill('S1');
  for (let n = 2; n <= 4; n += 1) {
    await page.locator('#scoreNewTab').click();
    await page.locator('#scoreTitle').fill(`S${n}`);
  }
  await page.getByRole('button', { name: 'Partituras', exact: true }).click();
  const drawer = page.locator('.scores-drawer');
  await drawer.getByRole('button', { name: 'Nueva carpeta' }).click();
  await page.keyboard.type('Coros');
  await page.keyboard.press('Enter');
  const folder = drawer.locator('.scores-drawer-folder');
  const head = folder.locator('.scores-drawer-folder-head');
  const zone = drawer.locator('.scores-drawer-dropzone');
  const tabs = page.locator('.score-doc-tab');
  // Empty: it can be dragged (into another folder), but there is nothing to open.
  await head.hover();
  await page.mouse.down();
  await page.mouse.move(700, 400, { steps: 5 });
  await expect(head).toHaveClass(/is-dragging/);
  await expect(zone).toBeHidden();
  await page.mouse.up();
  await expect(head).not.toHaveClass(/is-dragging/);
  for (const name of ['S2', 'S3']) await drawer.locator('.scores-drawer-score', { hasText: name }).dragTo(folder);
  await expect(folder.locator('.scores-drawer-score')).toHaveText(['S2', 'S3']);

  // Leaves only the first tab open, whichever it is.
  const closeTabs = async () => {
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    while (await tabs.count() > 1) await page.locator('.score-doc-tab-close').nth(1).click();
    await page.getByRole('button', { name: 'Partituras', exact: true }).click();
  };
  const drop = async () => {
    await head.hover();
    await page.mouse.down();
    await page.mouse.move(700, 400, { steps: 5 });
    await page.mouse.move(900, 500, { steps: 5 });
    await expect(zone).toBeVisible();
    await expect(zone).toHaveClass(/is-over/);
    await page.mouse.up();
    await expect(zone).toBeHidden();
  };

  // Expanded.
  await closeTabs();
  await expect(tabs).toHaveCount(1);
  await page.evaluate(() => {
    const original = DataTransfer.prototype.setDragImage;
    DataTransfer.prototype.setDragImage = function (node, ...rest) {
      window.dragImage = { text: node.textContent, icons: node.querySelectorAll('svg').length, width: node.offsetWidth };
      return original.call(this, node, ...rest);
    };
  });
  await drop();
  // The drag image is only the folder icon and its name.
  const image = await page.evaluate(() => window.dragImage);
  expect(image).toMatchObject({ text: 'Coros', icons: 1 });
  expect(image.width).toBeGreaterThan(40);
  await expect(drawer.locator('.scores-drawer-ghost')).toHaveCount(0);
  await expect(tabs).toHaveCount(3);
  await expect(page.locator('#scoreTitle')).toHaveValue('S2');
  await expect(drawer).toBeVisible();

  // Collapsed.
  await closeTabs();
  await expect(tabs).toHaveCount(1);
  await folder.locator('.scores-drawer-folder-toggle').click();
  await expect(folder).toHaveClass(/is-collapsed/);
  await drop();
  await expect(tabs).toHaveCount(3);
  await expect(page.locator('#scoreTitle')).toHaveValue('S2');

  // The opened tabs are saved.
  await page.waitForTimeout(500);
  await page.reload();
  await page.waitForFunction(() => window.scoreEditor && document.querySelector('.score-doc-tab-input'));
  await expect(tabs).toHaveCount(3);

  // Dropped back on the drawer, nothing changes.
  await page.getByRole('button', { name: 'Partituras', exact: true }).click();
  await head.dragTo(drawer.locator('.scores-drawer-root'));
  await expect(zone).toBeHidden();
  await expect(tabs).toHaveCount(3);
  expect(errors).toEqual([]);
});

test('Pro: folders nest, with the button on the chosen folder or by dragging one into another', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await asPro(page);
  await open(page, '/es/');
  await page.locator('#scoreTitle').fill('S1');
  for (let n = 2; n <= 3; n += 1) {
    await page.locator('#scoreNewTab').click();
    await page.locator('#scoreTitle').fill(`S${n}`);
  }
  const handle = page.getByRole('button', { name: 'Partituras', exact: true });
  await handle.click();
  const drawer = page.locator('.scores-drawer');
  const create = async (name) => {
    await drawer.getByRole('button', { name: 'Nueva carpeta', exact: true }).click();
    await page.keyboard.type(name);
    await page.keyboard.press('Enter');
  };
  const folder = (name) => drawer.locator('.scores-drawer-folder').filter({ has: page.locator(`xpath=./div//span[text()="${name}"]`) });
  const head = (name) => folder(name).locator('> .scores-drawer-folder-head');
  const inside = (name) => folder(name).locator('> .scores-drawer-list > .scores-drawer-folder > .scores-drawer-folder-head .scores-drawer-folder-name');
  const top = drawer.locator('.scores-drawer-tree > .scores-drawer-folder > .scores-drawer-folder-head .scores-drawer-folder-name');

  // Nothing chosen: both at the top. An empty one shows the ghost before its text.
  await create('Coros');
  await create('Bach');
  await expect(top).toHaveText(['Bach', 'Coros']);
  const empty = folder('Bach').locator('.scores-drawer-empty');
  await expect(empty).toHaveText('Arrastrá partituras acá');
  expect(await empty.evaluate((node) => node.firstChild.nodeName.toLowerCase())).toBe('svg');

  // The chosen folder (folded by that same click) takes the new ones, side by side, and unfolds.
  await head('Coros').locator('.scores-drawer-folder-toggle').click();
  await expect(folder('Coros')).toHaveClass(/is-current/);
  await create('Renacimiento');
  await create('Barroco');
  await expect(inside('Coros')).toHaveText(['Barroco', 'Renacimiento']);
  await expect(top).toHaveText(['Bach', 'Coros']);

  // Dragged into another one, two levels down; only the innermost folder is marked.
  await head('Bach').hover();
  await page.mouse.down();
  await head('Coros').hover();
  await head('Barroco').hover();
  await head('Barroco').hover();
  await expect(drawer.locator('.is-over')).toHaveCount(1);
  await expect(folder('Barroco')).toHaveClass(/is-over/);
  await page.mouse.up();
  await expect(inside('Barroco')).toHaveText(['Bach']);
  await expect(top).toHaveText(['Coros']);

  // Not into its own subfolder.
  await head('Coros').dragTo(head('Bach'));
  await expect(top).toHaveText(['Coros']);
  await expect(inside('Barroco')).toHaveText(['Bach']);

  // A score dropped on a nested folder stays there, and the folders around count it.
  await drawer.locator('.scores-drawer-score', { hasText: 'S2' }).dragTo(head('Bach'));
  await expect(folder('Bach').locator('.scores-drawer-score')).toHaveText(['S2']);
  await expect(head('Coros').locator('.scores-drawer-count')).toHaveText('1');

  // It survives a reload.
  await page.waitForTimeout(500);
  await page.reload();
  await page.waitForFunction(() => window.scoreEditor && document.querySelector('.score-doc-tab-input'));
  await handle.click();
  await expect(inside('Barroco')).toHaveText(['Bach']);

  // Deleting a folder moves what it held up one level.
  await head('Bach').hover();
  await head('Bach').getByRole('button', { name: /Eliminar carpeta/ }).click();
  await expect(folder('Barroco').locator('> .scores-drawer-list > .scores-drawer-score')).toHaveText(['S2']);
  await head('Barroco').hover();
  await head('Barroco').getByRole('button', { name: /Eliminar carpeta/ }).click();
  await expect(folder('Coros').locator('> .scores-drawer-list > .scores-drawer-score')).toHaveText(['S2']);

  // Back to the top: dragged to the root area. Nothing is chosen after reopening, so a new one goes there too.
  await head('Renacimiento').dragTo(drawer.locator('.scores-drawer-root'));
  await expect(top).toHaveText(['Renacimiento', 'Coros']);
  await create('Suelta');
  await expect(top).toHaveText(['Suelta', 'Renacimiento', 'Coros']);

  // A folder dropped on the editor also opens the scores of its subfolders.
  await head('Coros').dragTo(head('Suelta'));
  await expect(inside('Suelta')).toHaveText(['Coros']);
  await page.keyboard.press('Escape');
  await expect(drawer).toBeHidden();
  const tabs = page.locator('.score-doc-tab');
  while (await tabs.count() > 1) await page.locator('.score-doc-tab-close').nth(1).click();
  await handle.click();
  await head('Suelta').hover();
  await page.mouse.down();
  await page.mouse.move(700, 400, { steps: 5 });
  await page.mouse.move(900, 500, { steps: 5 });
  await expect(drawer.locator('.scores-drawer-dropzone')).toHaveClass(/is-over/);
  await page.mouse.up();
  await expect(page.locator('#scoreTitle')).toHaveValue('S2');
  expect(errors).toEqual([]);
});
