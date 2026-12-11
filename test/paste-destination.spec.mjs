import { test, expect } from '@playwright/test';
import { createScoreModel } from '../src/client/score-model.js';

const M = createScoreModel({ grandStaff: true });

const written = () => {
  const score = M.emptyScore();
  M.measures(score, 0)[0].push({ d: 'q', n: 37 }, { d: 'q', n: 39 });
  return score;
};

async function copyBoth(page) {
  await page.addInitScript(score => {
    localStorage.setItem('scoreEditor.tabs.v1', JSON.stringify({ active: 0, scores: [score] }));
  }, written());
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.goto('/es/');
  await page.keyboard.press('Escape');
  await page.locator('[id="e0-0"] .notehead').click({ force: true });
  await page.locator('[id="e0-1"] .notehead').click({ modifiers: ['ControlOrMeta'], force: true });
  await page.keyboard.press('ControlOrMeta+c');
}

const pitches = page => page.evaluate(() => scoreEditor.score.rows.flatMap(row => row.flat()).map(ev => ev.n));

test('pasting right after opening a new tab writes the notes, not the title', async ({ page }) => {
  await copyBoth(page);
  await page.locator('#scoreNewTab').click();
  const title = page.locator('.score-doc-tab-input');
  await expect(title).toBeFocused();
  const name = await title.inputValue();
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => pitches(page)).toEqual([37, 39]);
  expect(await page.evaluate(() => scoreEditor.score.title)).toBe(name);
});

test('pasting with no bar chosen appends after the written bars', async ({ page }) => {
  await copyBoth(page);
  await page.locator('[id="e0-0"] .notehead').click({ force: true });
  await page.keyboard.press('Escape');
  await page.keyboard.press('ControlOrMeta+v');
  await expect.poll(() => page.evaluate(() => scoreEditor.score.rows[0][1].map(ev => ev.n))).toEqual([37, 39]);
  expect(await pitches(page)).toEqual([37, 39, 37, 39]);
});
