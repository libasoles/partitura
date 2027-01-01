import { test, expect } from '@playwright/test';

test('three voices: the upper two share a beam, each note keeps its colour, and Delete splits the beam of both', async ({ page }) => {
  const line = (v, ns) => ns.map((n, k) => ({ d: 'e', n, v, at: k * 12 }));
  const measure = [line(1, [49, 48]), line(2, [39, 41]), line(3, [35, 37])].flat().sort((a, b) => a.at - b.at);
  await page.addInitScript((measure) => {
    if (!sessionStorage.getItem('f')) localStorage.setItem('scoreEditor.tabs.v1', JSON.stringify({ active: 0, scores: [{ instrument: 'piano', clef: 'treble', meter: '4/4', tools: { voices: true }, rows: [[measure]] }] }));
    sessionStorage.setItem('f', '1');
  }, measure);
  await page.goto('/es/');
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  const beams = page.locator('#scoreStage g.beam');
  await expect(beams).toHaveCount(2);
  await expect(page.locator('#scoreStage g.note')).toHaveCount(6);
  await expect(page.locator('#scoreStage g.beam g.chord')).toHaveCount(2);
  const voices = await page.locator('#scoreStage g.note').evaluateAll((notes) => notes.map((note) => note.dataset.voice).sort().join(''));
  expect(voices).toBe('112233');
  const shared = page.locator('#scoreStage g.beam:has(g.chord)');
  expect(await shared.getAttribute('data-voice')).toBeNull();
  await page.locator('[id="e0-1"] .notehead').click(); // one note of the chord, not the chord
  await expect(page.locator('#scoreStage g.note.is-selected')).toHaveCount(1);
  await shared.locator(':scope > polygon').first().click();
  await page.keyboard.press('Delete');
  await expect(beams).toHaveCount(1);
  await expect(page.locator('#scoreStage g.chord')).toHaveCount(2);
});
