import { test, expect } from '@playwright/test';
import { asPro } from './pro.mjs';

async function ready(page, url = '/es/') {
  await page.goto(url);
  await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
  await page.waitForFunction(() => window.scoreEditor);
}

const overlap = (a, b) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;

test('the metronome mark stays clear of a chord written at the start', async ({ page }) => {
  await ready(page);
  await page.evaluate(() => window.scoreEditor.apply({
    instrument: 'guitar', clef: 'guitar', meter: '6/8', fifths: 3, tempo: 109,
    chords: { 0: [{ at: 0, name: 'A' }] },
    rows: [[[{ d: 'e', n: 32, at: 0 }, { d: 'e', n: 31, at: 12 }, { d: 'e', n: 32, at: 24 }, { d: 'q', dot: 1, n: 33, at: 36 }], [], [], []]],
  }));
  await expect(page.locator('.score-chord-trigger')).toHaveCount(1);
  const boxes = await page.evaluate(() => {
    const plain = (r) => ({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
    const chord = [...document.querySelectorAll('#scoreStage g.dir')].find((node) => node.querySelector('tspan[font-weight="bold"]'));
    return { tempo: plain(document.querySelector('#scoreStage g.tempo').getBoundingClientRect()), chord: plain(chord.getBoundingClientRect()) };
  });
  expect(overlap(boxes.tempo, boxes.chord)).toBe(false);
});

test('a new score shows the default tempo and clicking it opens a small slider', async ({ page }) => {
  await ready(page);
  await page.locator('#scoreNewTab').click();
  expect(await page.evaluate(() => window.scoreEditor.score.tempo)).toBe(120);
  await expect(page.locator('#scoreStage svg.definition-scale g.tempo')).toContainText('120');

  const trigger = page.locator('.score-tempo-trigger');
  await trigger.click();
  const popup = page.locator('#scoreTempoPopup');
  await expect(popup).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  // Anchored under the mark.
  const [anchor, box] = await Promise.all([trigger.boundingBox(), popup.boundingBox()]);
  expect(Math.abs(box.y - (anchor.y + anchor.height + 6))).toBeLessThan(2);
  expect(box.width).toBeLessThan(260);

  await popup.getByRole('slider').fill('90');
  expect(await page.evaluate(() => window.scoreEditor.score.tempo)).toBe(90);
  await expect(page.locator('#scoreStage svg.definition-scale g.tempo')).toContainText('90');
  await expect(popup).toBeVisible();
  await expect(popup.locator('output')).toHaveText('♩ = 90');

  await page.keyboard.press('Escape');
  await expect(popup).toBeHidden();
  // Undo restores the default.
  await page.locator('#scoreStage').focus();
  await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z');
  expect(await page.evaluate(() => window.scoreEditor.score.tempo)).toBe(120);
});

test('the metronome mark of an empty first measure sits at the end of the time signature, like with notes', async ({ page }) => {
  await asPro(page);
  await ready(page, '/es/');
  const gap = (data) => page.evaluate(async (d) => {
    window.scoreEditor.apply(d);
    await new Promise((r) => setTimeout(r, 600));
    const tempo = document.querySelector('#scoreStage g.tempo').getBoundingClientRect();
    const meter = document.querySelector('#scoreStage g.system g.meterSig').getBoundingClientRect();
    return tempo.left - meter.right;
  }, data);
  const note = [{ d: 'q', n: 32, at: 0 }];
  for (const base of [{ instrument: 'piano' }, { instrument: 'voices', parts: 3 }]) {
    const empty = await gap({ ...base, tempo: 108, rows: [[[], [], [], []]] });
    const full = await gap({ ...base, tempo: 108, rows: [[note, [], [], []]] });
    expect(empty).toBeLessThanOrEqual(0);
    expect(Math.abs(empty - full)).toBeLessThan(8);
  }
});
