import { test, expect } from '@playwright/test';

async function open(page) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('selectFixture')) localStorage.setItem('scoreEditor.tabs.v1', JSON.stringify({ active: 0, scores: [{
      instrument: 'piano', tools: { playback: true }, meter: '4/4', clef: 'treble', fifths: 0, tempo: 120,
      rows: [[[{ d: 'q', n: 35 }, { d: 'q', n: 37 }, { d: 'h', n: 39 }]]],
    }] }));
    sessionStorage.setItem('selectFixture', '1');
    const NativeAudioContext = window.AudioContext;
    window.audioStarts = [];
    window.AudioContext = class extends NativeAudioContext {
      createBufferSource() {
        const source = super.createBufferSource();
        const start = source.start.bind(source);
        source.start = (...args) => { window.audioStarts.push(args); start(...args); };
        return source;
      }
    };
  });
  await page.goto('/es/');
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
}

const heard = (page) => page.evaluate(() => window.audioStarts.length);

// Starts of one playback: the preview of the click is let finish first.
async function playedBy(page, action) {
  await page.waitForTimeout(1800);
  const before = await heard(page);
  await action();
  await page.waitForTimeout(800);
  return (await heard(page)) - before;
}

test('play and Space sound only the selected notes', async ({ page }) => {
  await open(page);
  const play = page.locator('#scorePlayback');
  await page.locator('[id="e0-1"] .notehead').click();
  expect(await playedBy(page, () => play.click())).toBe(1);
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  await page.locator('#scoreStage').focus();
  expect(await playedBy(page, () => page.keyboard.press('Space'))).toBe(1);
});

test('without a selection play sounds the whole score', async ({ page }) => {
  await open(page);
  expect(await playedBy(page, () => page.locator('#scorePlayback').click())).toBeGreaterThan(1);
});

test('Loop in the selection menu repeats the selected notes until pause', async ({ page }) => {
  await open(page);
  const play = page.locator('#scorePlayback');
  await page.locator('[id="e0-1"] .notehead').click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.locator('#scoreStage g.note.is-selected')).toHaveCount(2);
  await page.waitForTimeout(1800);
  const before = await heard(page);
  await page.locator('.score-selection-action[data-action="loop"]').click();
  await page.waitForTimeout(2200);
  expect((await heard(page)) - before).toBeGreaterThan(2);
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  await play.click();
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  await page.waitForTimeout(300);
  const stopped = await heard(page);
  await page.waitForTimeout(1200);
  expect(await heard(page)).toBe(stopped);
});

test('Loop is offered only for two or more consecutive notes', async ({ page }) => {
  await open(page);
  const loop = page.locator('.score-selection-action[data-action="loop"]');
  // The menu may float over the next note; the test only reads which actions it lists.
  await page.addStyleTag({ content: '.score-selection-menu { pointer-events: none; }' });
  await page.locator('[id="e0-0"] .notehead').click();
  // A single note is never offered as a loop.
  await expect(page.locator('#scoreStage g.note.is-selected')).toHaveCount(1);
  await expect(loop).toHaveCount(0);
  await page.locator('[id="e0-2"] .notehead').click({ modifiers: ['Shift'], force: true });
  await expect(page.locator('#scoreStage g.note.is-selected')).toHaveCount(2);
  await expect(loop).toHaveCount(0);
  await page.locator('[id="e0-1"] .notehead').click({ modifiers: ['Shift'], force: true });
  await expect(page.locator('#scoreStage g.note.is-selected')).toHaveCount(3);
  await expect(loop).toBeVisible();
});

test('Loop hides the menu and a click on the score ends it', async ({ page }) => {
  await open(page);
  const play = page.locator('#scorePlayback');
  await page.locator('[id="e0-1"] .notehead').click();
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page.locator('#scoreStage g.note.is-selected')).toHaveCount(2);
  await page.locator('.score-selection-action[data-action="loop"]').click();
  await expect(page.locator('.score-selection-menu')).toHaveCount(0);
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  const box = await page.locator('#scoreStage').boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + 4);
  await expect(play).toHaveAttribute('aria-pressed', 'false');
});
