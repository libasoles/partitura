import { test, expect } from '@playwright/test';
import { createScoreModel } from '../src/client/score-model.js';
import { encodeHandoff } from '../src/client/score-handoff.js';

const M = createScoreModel({ defaultClef: 'guitar' });

async function fragment(measureCount = 2) {
  const s = M.emptyScore();
  while (M.measures(s).length < measureCount) M.insertMeasure(s, M.measures(s).length);
  s.rows[0][0] = [{ d: 'h', n: 35 }, { d: 'h', n: 37 }, { d: 'h', n: 31, v: 2 }, { d: 'h', n: 33, v: 2 }];
  s.title = 'Desde guitar-chords';
  return encodeHandoff(M.sanitize(s), M);
}

async function ready(page) {
  await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
  await page.waitForFunction(() => window.scoreEditor && document.querySelector('.score-doc-tab-input'));
}

test('a score in the fragment opens as guitar with voices 1-2, intervals and playback on', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/es/?utm_source=guitar-chords#' + await fragment());
  await ready(page);
  await expect(page.locator('#scoreTitle')).toHaveValue('Desde guitar-chords');
  await expect(page.locator('.score-doc-tab')).toHaveCount(1); // a first visit: it replaces the blank score
  expect(new URL(page.url()).hash).toBe('');
  const score = await page.evaluate(() => window.scoreEditor.score);
  expect(score.instrument).toBe('guitar');
  expect(score.tools).toMatchObject({ voices: true, playback: true, intervals: true });
  await expect(page.locator('.score-voice-legend button[data-voice="1"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.score-voice-legend button[data-voice="2"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.score-voice-legend button[data-voice="3"]')).toHaveAttribute('aria-pressed', 'false');
  await expect(page.locator('#scoreIntervals')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#scorePlayback')).toBeVisible();

  // A reload keeps the score once, without importing it again.
  await page.reload();
  await ready(page);
  await expect(page.locator('.score-doc-tab')).toHaveCount(1);
  expect(errors).toEqual([]);
});

test('with scores already stored it opens in a new tab and says when measures were left out', async ({ page }) => {
  await page.goto('/es/');
  await ready(page);
  await page.locator('#scoreTitle').fill('Mía');
  await page.waitForTimeout(500); // debounced save
  // Un enlace viejo con #pro: la marca se quita y el import se lee igual.
  await page.goto('/es/#pro&' + await fragment(40));
  await ready(page);
  await expect(page.locator('#scoreTitle')).toHaveValue('Desde guitar-chords');
  await expect(page.locator('.score-doc-tab')).toHaveCount(2);
  await expect(page.locator('.toast-description')).toHaveText('Se trajeron los primeros 36 compases de la partitura.');
  expect(new URL(page.url()).hash).toBe('');
  expect(new URL(page.url()).searchParams.has('pro')).toBe(false);
  expect(await page.evaluate(() => window.ScoreModel.measures(window.scoreEditor.score).length)).toBe(36);
});
