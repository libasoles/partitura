import { test, expect } from '@playwright/test';
import M from '../src/client/score-model.js';
import { asAnonymous, asPro } from './pro.mjs';

test.use({ viewport: { width: 1920, height: 1080 } });

// do-sol-mi-re en corcheas en el primer compas; el resto vacio.
function source() {
  const score = M.emptyScore();
  [30, 34, 32, 31].forEach((n, i) => M.insertAt(score.rows[0][0], { d: 'e', n }, i * 12));
  return score;
}

// `patternItems` se guarda en la partitura (los patrones son por partitura); el resto son opciones del usuario.
async function open(page, { patternItems, ...extra } = {}) {
  const score = source();
  if (patternItems) score.patterns = patternItems;
  await page.addInitScript(({ score, extra }) => {
    localStorage.setItem('scoreEditor.tabs.v1', JSON.stringify({ active: 0, scores: [score] }));
    localStorage.setItem('partitura.settings.v1', JSON.stringify(extra));
  }, { score, extra });
  await asPro(page);
  await page.goto('/es/');
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  if (extra.patterns) await openDrawer(page);
}

async function openDrawer(page) {
  await page.locator('.score-library-handle').click();
  await settled(page);
}

// The drawer slides in: positions are only reliable once it stops.
const settled = (page) => page.locator('.score-library').evaluate((el) => Promise.all(el.getAnimations().map((animation) => animation.finished)));

test('the library is off until it is switched on in the settings', async ({ page }) => {
  await open(page);
  await expect(page.locator('.score-library')).toBeHidden();
  await page.locator('#scoreSettingsToggle').click();
  await page.getByRole('checkbox', { name: 'Biblioteca de patrones', exact: true }).check();
  await expect(page.locator('.score-library')).toBeVisible();
  await expect(page.locator('.score-library-empty')).toHaveText('No hay patrones guardados');
});

test('the library is Pro only and preserves saved patterns without Pro', async ({ page }) => {
  const pattern = M.patternFromMeasure(source(), 0);
  await open(page, { patterns: true, patternItems: [pattern] });
  await expect(page.locator('.score-library')).toBeVisible();
  await asAnonymous(page);
  await page.goto('/es/');
  await page.reload();
  await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
  await page.locator('#scoreSettingsToggle').click();
  await expect(page.getByRole('checkbox', { name: 'Biblioteca de patrones', exact: true })).toHaveCount(0);
  await expect(page.locator('.score-library')).toBeHidden();
  await page.keyboard.press('Escape');
  await asPro(page);
  await page.goto('/es/');
  await page.reload();
  await openDrawer(page);
  await expect(page.locator('.score-pattern')).toHaveCount(1);
});

test('Shift+S saves the selected notes as degrees and a drag writes them at the dropped pitch', async ({ page }) => {
  await open(page, { patterns: true });
  await page.locator('#scoreStage').focus();
  await page.locator('[id="e0-0"] .notehead').click();
  for (let i = 0; i < 3; i += 1) await page.keyboard.press('Shift+ArrowRight');
  const first = await page.locator('[id="e0-0"] .notehead').boundingBox();
  await page.keyboard.press('Shift+S');
  await expect(page.locator('.score-pattern')).toHaveCount(1);
  await expect(page.locator('.score-pattern-notes g.note')).toHaveCount(4);
  // Saved once: the same selection again does not add a duplicate.
  await page.keyboard.press('Shift+S');
  await expect(page.locator('.score-pattern')).toHaveCount(1);

  // Drag the relative section onto the second measure, two steps above where the original began.
  const item = await page.locator('.score-pattern-notes').boundingBox();
  const target = first;
  const staff = await page.locator('#scoreStage g.measure').nth(1).boundingBox();
  await page.mouse.move(item.x + item.width / 2, item.y + item.height / 2);
  await page.mouse.down();
  await page.mouse.move(staff.x + 40, target.y + target.height / 2 - 10, { steps: 8 });
  await page.mouse.up();
  const notes = await page.evaluate(() => window.scoreEditor.score.rows[0][1].map((ev) => ev.n));
  expect(notes).toHaveLength(4);
  expect(notes.map((n) => n - notes[0])).toEqual([0, 4, 2, 1]);

  // With the rhythm switch on, the same pattern is drawn and written all at one pitch.
  const heads = () => page.locator('.score-pattern-notes .notehead').evaluateAll((els) => new Set(els.map((el) => Math.round(el.getBoundingClientRect().y))).size);
  expect(await heads()).toBe(4);
  const toggle = page.locator('.score-pattern').getByRole('switch', { name: 'Solo el patrón rítmico' });
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  expect(await heads()).toBe(1);
  expect(await page.evaluate(() => window.scoreEditor.score.patterns[0].flat)).toBe(true);
  const third = await page.locator('#scoreStage g.measure').nth(2).boundingBox();
  const rhythm = await page.locator('.score-pattern-notes').boundingBox();
  await page.mouse.move(rhythm.x + rhythm.width / 2, rhythm.y + rhythm.height / 2);
  await page.mouse.down();
  await page.mouse.move(third.x + 40, third.y + third.height * 0.25, { steps: 8 });
  await page.mouse.up();
  const flat = await page.evaluate(() => window.scoreEditor.score.rows[0][2].map((ev) => ev.n));
  expect(flat).toHaveLength(4);
  expect(new Set(flat).size).toBe(1);
  // Off again: the melody comes back.
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'false');
  expect(await heads()).toBe(4);
  expect(await page.evaluate(() => 'flat' in window.scoreEditor.score.patterns[0])).toBe(false);
});

test('the remove button is always visible in the top right corner, above the rhythm switch', async ({ page }) => {
  await open(page, { patterns: true, patternItems: [M.patternFromMeasure(source(), 0)] });
  const remove = page.getByRole('button', { name: 'Quitar patrón' });
  await expect(remove).toHaveCSS('opacity', '1');
  const item = await page.locator('.score-pattern').boundingBox();
  const box = await remove.boundingBox();
  const toggle = await page.locator('.score-pattern-rhythm').boundingBox();
  expect(Math.abs(box.x + box.width - item.x - item.width)).toBeLessThan(1);
  expect(box.y - item.y).toBeLessThan(8);
  expect(toggle.y).toBeGreaterThanOrEqual(box.y + box.height);
  // The strokes of both icons and of the drawer's close button end at the same right edge.
  const inkRight = (selector) => page.locator(`${selector} svg`).evaluate((svg) => Math.max(...[...svg.children].map((el) => el.getBoundingClientRect().right)));
  const edges = [await inkRight('.score-library-close'), await inkRight('.score-pattern-remove'), await inkRight('.score-pattern-rhythm')];
  expect(Math.max(...edges) - Math.min(...edges)).toBeLessThan(1);
  await page.mouse.move(900, 900);
  await page.locator('.score-library').screenshot({ path: 'test-results/pattern-align.png' });
  await remove.click();
  await expect(page.locator('.score-pattern')).toHaveCount(0);
});

test('multi-measure patterns stay on one scrollable line with internal barlines', async ({ page }) => {
  const score = source();
  score.rows[0][0] = [{ d: 'h', n: 37 }, { d: 'e', n: 37 }, { d: 'e', n: 36 }];
  score.rows[0][1] = [{ d: 'e', n: 35 }, { d: 'e', n: 35 }, { d: 'q', rest: true }, { d: 'e', rest: true }, { d: 'e', n: 34 }];
  score.rows[0][2] = structuredClone(score.rows[0][1]);
  score.rows[0][3] = structuredClone(score.rows[0][1]);
  const refs = [0, 1, 2, 3].flatMap(mi => score.rows[0][mi].map((_, i) => ({ mi, i })));
  const pattern = M.patternFrom(score, refs);
  await open(page, { patterns: true, patternItems: [pattern] });
  const preview = page.locator('.score-pattern-notes');
  await expect(preview.locator('g.system')).toHaveCount(1);
  await expect(preview.locator('g.measure')).toHaveCount(4);
  await expect(preview.locator('g.note')).toHaveCount(12);
  await expect(preview.locator('g.rest')).toHaveCount(6);
  await expect(preview.locator('g.barLine:not([display="none"])')).toHaveCount(3);
  const scroll = page.locator('.score-pattern-scroll');
  expect(await scroll.evaluate(el => el.scrollWidth > el.clientWidth)).toBe(true);
  const rhythmBefore = await page.locator('.score-pattern-rhythm').boundingBox();
  await scroll.evaluate(el => { el.scrollLeft = el.scrollWidth; });
  expect(await scroll.evaluate(el => el.scrollLeft)).toBeGreaterThan(0);
  expect(await page.locator('.score-pattern-rhythm').boundingBox()).toEqual(rhythmBefore);
  const last = await preview.locator('g.note').last().boundingBox();
  const frame = await scroll.boundingBox();
  expect(last.x).toBeGreaterThanOrEqual(frame.x);
  expect(last.x + last.width).toBeLessThanOrEqual(frame.x + frame.width);
});

test('saved patterns show both kinds of links and restore them when applied', async ({ page }) => {
  const score = source();
  score.rows[0][0] = [{ d: 'h', n: 37, tie: true }];
  score.rows[0][1] = [{ d: 'q', n: 37, slur: true }, { d: 'q', n: 38 }];
  const pattern = M.patternFrom(score, [{ mi: 0, i: 0 }, { mi: 1, i: 0 }, { mi: 1, i: 1 }]);
  await open(page, { patterns: true, patternItems: [JSON.parse(JSON.stringify(pattern))] });
  const preview = page.locator('.score-pattern-notes');
  await expect(preview.locator('g.tie')).toHaveCount(1);
  await expect(preview.locator('g.slur')).toHaveCount(1);
  // Arcs sit outside g.layer; the crop must include their complete bounds.
  for (const arc of await preview.locator('g.tie, g.slur').all()) {
    const box = await arc.boundingBox();
    const frame = await preview.locator('.score-pattern-staff').boundingBox();
    expect(box.y).toBeGreaterThanOrEqual(frame.y);
    expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height);
  }
  await page.locator('#scoreStage g.measure').nth(1).click({ position: { x: 30, y: 4 }, force: true });
  await preview.click();
  await expect(page.locator('#scoreStage g.tie')).toHaveCount(1);
  await expect(page.locator('#scoreStage g.slur')).toHaveCount(1);
});

test('a chosen measure is saved with Shift+S and a click on a pattern writes it there', async ({ page }) => {
  await open(page, { patterns: true });
  const measure = await page.locator('#scoreStage g.measure').nth(0).boundingBox();
  // Click the empty stretch between the last note and the barline to choose the measure.
  const last = await page.locator('[id="e0-3"]').boundingBox();
  await page.mouse.click((last.x + last.width + measure.x + measure.width) / 2, measure.y + measure.height / 2);
  await page.keyboard.press('Shift+S');
  await expect(page.locator('.score-pattern')).toHaveCount(1);
  await settled(page);
  await page.locator('#scoreStage g.measure').nth(1).click({ position: { x: 30, y: 4 }, force: true });
  await page.locator('.score-pattern-notes').click();
  const count = await page.evaluate(() => window.scoreEditor.score.rows[0][1].length);
  expect(count).toBe(4);
});

test('patterns belong to each score and are not shared between tabs', async ({ page }) => {
  const pattern = M.patternFromMeasure(source(), 0);
  await open(page, { patterns: true, patternItems: [pattern] });
  await expect(page.locator('.score-pattern')).toHaveCount(1);
  await page.locator('#scoreNewTab').first().click();
  await expect(page.locator('.score-library-empty')).toBeVisible();
  await expect(page.locator('.score-pattern')).toHaveCount(0);
});

test('an empty library imports the patterns of another score, and the drawer closes', async ({ page }) => {
  const pattern = M.patternFromMeasure(source(), 0);
  await open(page, { patterns: true, patternItems: [pattern] });
  await expect(page.locator('.score-library-import')).toBeHidden();
  await page.locator('.score-library-close').click();
  await expect(page.locator('.score-library')).toBeHidden();
  await page.locator('#scoreNewTab').first().click();
  await openDrawer(page);
  await expect(page.locator('.score-library-import h3')).toHaveText('Importar de…');
  await page.locator('.score-library-import button').click();
  await expect(page.locator('.score-pattern')).toHaveCount(1);
  await expect(page.locator('.score-library-import')).toBeHidden();
  expect(await page.evaluate(() => window.scoreEditor.score.patterns.length)).toBe(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('.score-library')).toBeHidden();
});

test('on a narrower window the drawer steps aside while a pattern is dragged onto the score', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 900 });
  await open(page, { patterns: true, patternItems: [M.patternFromMeasure(source(), 0)] });
  const item = await page.locator('.score-pattern-notes').boundingBox();
  const panel = await page.locator('.score-library').boundingBox();
  const measure = await page.locator('#scoreStage g.measure').nth(1).boundingBox();
  await page.mouse.move(item.x + 20, item.y + item.height / 2);
  await page.mouse.down();
  await page.mouse.move(Math.max(panel.x + panel.width + 20, measure.x + 30), measure.y + measure.height / 2, { steps: 8 });
  await expect(page.locator('.score-library')).toHaveClass(/is-tucked/);
  await page.mouse.up();
  await expect(page.locator('.score-library')).not.toHaveClass(/is-tucked/);
  expect(await page.evaluate(() => window.scoreEditor.score.rows[0][1].length)).toBe(4);
});

test('saved patterns come with a drag hint and use the site tooltip, unclipped', async ({ page }) => {
  await open(page, { patterns: true, patternItems: [M.patternFromMeasure(source(), 0)] });
  await expect(page.locator('.score-library-hint')).toHaveText('Arrastrá un patrón sobre un compás');
  const panel = await page.locator('.score-library').boundingBox();
  const hint = await page.locator('.score-library-hint').boundingBox();
  expect(Math.abs(hint.y + hint.height - panel.y - panel.height)).toBeLessThan(2);
  await expect(page.locator('.score-pattern [title]')).toHaveCount(0);
  const melody = page.locator('.score-pattern-melody');
  await expect(melody).toHaveAttribute('data-tooltip', 'Arrastrá el patrón melódico');
  await melody.hover();
  await expect.poll(() => melody.evaluate((el) => getComputedStyle(el, '::after').opacity)).toBe('1');
  await page.screenshot({ path: 'test-results/pattern-tooltip.png' });
  // The blank space between the drawing and the buttons does not show it.
  const box = await melody.boundingBox();
  const remove = await page.locator('.score-pattern-remove').boundingBox();
  expect(remove.x - box.x - box.width).toBeGreaterThan(20);
  await page.mouse.move((box.x + box.width + remove.x) / 2, box.y + box.height / 2);
  await expect.poll(() => melody.evaluate((el) => getComputedStyle(el, '::after').opacity)).toBe('0');
});
