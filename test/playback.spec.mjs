import { test, expect } from '@playwright/test';
import { asPro } from './pro.mjs';

async function open(page, instrument = 'piano', overrides = {}) {
  await page.addInitScript(({ instrument, overrides }) => {
    if (!sessionStorage.getItem('playbackFixture')) localStorage.setItem('scoreEditor.tabs.v1', JSON.stringify({ active: 0, scores: [{
      instrument, meter: '4/4', clef: instrument === 'piano' ? 'treble' : 'guitar', fifths: 0, tempo: 120,
      rows: [[[{ d: 'w', n: 35 }]]], lower: { 0: [{ d: 'w', n: 28 }] },
      ...overrides,
    }] }));
    sessionStorage.setItem('playbackFixture', '1');
    const NativeAudioContext = window.AudioContext;
    window.audioStarts = [];
    // Selecting a note auditions it; count only what starts after the play gesture.
    let counting = false;
    document.addEventListener('click', (event) => {
      if (counting || !event.target.closest?.('#scorePlayback')) return;
      counting = true;
      window.audioStarts.length = 0;
    }, true);
    window.AudioContext = class extends NativeAudioContext {
      constructor(...args) { super(...args); window.playbackContext = this; }
      createBufferSource() {
        const source = super.createBufferSource();
        const start = source.start.bind(source);
        source.start = (...args) => { window.audioStarts.push({ args, length: source.buffer.length }); start(...args); };
        return source;
      }
    };
  }, { instrument, overrides });
  if (instrument === 'voices') await asPro(page);
  await page.goto('/es/');
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  await page.waitForFunction(() => !document.getAnimations().some(a => a.animationName === 'score-tool-fade-in' && a.playState !== 'finished'));
}

async function enable(page) {
  await page.locator('#scoreSettingsToggle').click();
  await page.getByRole('checkbox', { name: 'Reproducción', exact: true }).check();
  await page.keyboard.press('Escape');
}

for (const leadingRests of [false, true]) {
  test(`anacrusa ${leadingRests ? 'con silencios' : 'sin relleno'}: audio y cursor avanzan tras la corchea`, async ({ page }) => {
    await open(page, 'piano', {
      meter: '6/8', tempo: 30, tools: { playback: true }, lower: {},
      rows: [[[
        ...(leadingRests ? [{ d: 'q', dot: true, rest: true }, { d: 's', rest: true }] : []),
        { d: 'e', n: 35 },
      ], [{ d: 'h', dot: true, n: 37 }]]],
    });
    await page.locator('#scorePlayback').click();
    await expect.poll(() => page.evaluate(() => window.audioStarts.length)).toBe(2);
    const starts = await page.evaluate(() => window.audioStarts.map(({ args }) => args[0]));
    expect(starts[1] - starts[0]).toBeCloseTo(1, 3);
    const cursor = page.locator('.score-playback-cursor');
    await expect(cursor).toHaveAttribute('data-measure', '0');
    const head = await page.locator(`[id="e0-${leadingRests ? 2 : 0}"] .notehead`).boundingBox();
    expect((await cursor.boundingBox()).x).toBeGreaterThanOrEqual(head.x);
    await expect(cursor).toHaveAttribute('data-measure', '1', { timeout: 2000 });
    expect(Number(await cursor.getAttribute('data-time'))).toBeLessThan(24);
  });
}

for (const tools of [{ voices: true, playback: true }, { voices: true }, { playback: true }]) {
  test(`the left toolbar stays in the viewport while scrolling (${Object.keys(tools).join(', ')})`, async ({ page }) => {
    await open(page, 'piano', {
      rows: Array.from({ length: 12 }, () => [[{ d: 'w', n: 35 }]]), tools,
    });
    const first = page.locator(tools.playback ? '#scorePlayback' : '.score-voice-legend');
    const last = page.locator(tools.voices ? '.score-voice-legend' : '#scorePlayback');
    const initial = await first.boundingBox();
    const stickyTop = await page.locator('.score-side').evaluate(e => parseFloat(getComputedStyle(e).top));
    for (const y of [initial.y + 100, initial.y + 400]) {
      await page.evaluate(y => window.scrollTo(0, y), y);
      await expect.poll(async () => (await first.boundingBox()).y).toBeCloseTo(stickyTop, 0);
      expect((await last.boundingBox()).y + (await last.boundingBox()).height).toBeLessThan(1000);
      expect((await first.boundingBox()).x).toBeCloseTo(initial.x, 0);
    }
    await page.evaluate(() => {
      const stage = document.querySelector('#scoreStage').getBoundingClientRect();
      window.scrollBy(0, stage.bottom - 100);
    });
    await expect.poll(async () => {
      const end = await last.boundingBox();
      const stage = await page.locator('#scoreStage').boundingBox();
      return end.y + end.height - stage.y - stage.height;
    }).toBeLessThanOrEqual(1);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect.poll(async () => (await first.boundingBox()).y).toBeCloseTo(initial.y, 0);
  });
}

test('play follows active voices on both staves and keeps playing and reschedules when they change', async ({ page }) => {
  await open(page, 'piano', {
    rows: [[[{ d: 'w', n: 35, v: 1, at: 0 }, { d: 'w', n: 37, v: 2, at: 0 }]]],
    lower: { 0: [{ d: 'w', n: 28, v: 1, at: 0 }, { d: 'w', n: 30, v: 2, at: 0 }] },
    tools: { voices: true, playback: true },
  });
  const play = page.locator('#scorePlayback');
  const voice = page.locator('.score-voice-legend button[data-voice="2"]');
  await voice.click();
  await play.click();
  await expect(play).toHaveAccessibleName('Pausar');
  expect(await page.evaluate(() => window.audioStarts.length)).toBe(2);
  await play.click();
  await voice.click();
  await page.evaluate(() => { window.audioStarts = []; });
  await play.click();
  await expect(play).toHaveAccessibleName('Pausar');
  expect(await page.evaluate(() => window.audioStarts.length)).toBe(4);
  await page.evaluate(() => { window.audioStarts = []; });
  await voice.click();
  await expect.poll(() => page.evaluate(() => window.audioStarts.length)).toBe(2);
  await expect(play).toHaveAccessibleName('Pausar');
});

test('playback sits left of the staff above voices; settings show play and pause', async ({ page }) => {
  await open(page);
  await page.locator('#scoreSettingsToggle').click();
  const popup = page.locator('#scoreSettingsPopup');
  const category = popup.locator('.score-settings-category').filter({ has: page.getByRole('checkbox', { name: 'Reproducción', exact: true }) });
  await expect(category.getByRole('img', { name: 'Reproducir', exact: true })).toBeVisible();
  await expect(category.getByRole('img', { name: 'Pausar', exact: true })).toBeVisible();
  await category.getByRole('checkbox').check();
  await popup.getByRole('checkbox', { name: 'Voces', exact: true }).check();
  await page.keyboard.press('Escape');
  const button = page.locator('#scorePlayback');
  await expect(page.locator('#scoreBarlines #scorePlayback')).toHaveCount(0);
  const bounds = await button.boundingBox();
  const staff = await page.locator('#scoreStage g.staff > path').first().boundingBox();
  const voices = await page.locator('.score-voice-legend').boundingBox();
  expect(bounds.x + bounds.width).toBeLessThan(staff.x);
  expect(bounds.y + bounds.height).toBeLessThan(voices.y);
  await page.screenshot({ path: '/tmp/partitura-playback-left.png' });
});

test('the playhead follows audio and notation, pauses, and moves to the next row', async ({ page }) => {
  await open(page, 'piano', {
    rows: [[[{ d: 'q', n: 35 }, { d: 'q', rest: true }, { d: 'q', n: 37 }, { d: 'q', n: 38 }]], [[{ d: 'w', n: 39 }]]],
    lower: { 0: [{ d: 'w', n: 28 }], 1: [{ d: 'w', n: 30 }] },
  });
  await enable(page);
  const button = page.locator('#scorePlayback');
  const cursor = page.locator('.score-playback-cursor');
  await expect(cursor).toHaveCount(0);
  await button.click();
  await expect(cursor).toHaveCount(1);
  await page.waitForFunction(() => Number(document.querySelector('.score-playback-cursor')?.dataset.time) > 10);
  const initial = await page.evaluate(() => {
    const cursor = document.querySelector('.score-playback-cursor');
    const head = document.querySelector('[id="e0-0"] .notehead').getBoundingClientRect();
    const rest = document.querySelector('[id="e0-1"]').getBoundingClientRect();
    const box = cursor.getBoundingClientRect();
    const time = Number(cursor.dataset.time);
    const staves = [...document.querySelector('[id="m0"]').querySelectorAll(':scope > g.staff')];
    const expected = (head.left + head.right) / 2 + ((rest.left + rest.right - head.left - head.right) / 2) * time / window.ScoreModel.DIVISIONS;
    return { x: box.x, y: box.y, height: box.height, expected, time,
      audioTime: (window.playbackContext.currentTime - window.audioStarts[0].args[0]) * 2 * window.ScoreModel.DIVISIONS,
      staffHeight: staves.at(-1).querySelectorAll(':scope > path')[4].getBoundingClientRect().bottom - staves[0].querySelector('path').getBoundingClientRect().top };
  });
  expect(Math.abs(initial.x + 1 - initial.expected)).toBeLessThan(3);
  expect(Math.abs(initial.time - initial.audioTime)).toBeLessThan(3);
  expect(initial.height).toBeGreaterThan(initial.staffHeight);
  await button.click();
  const paused = await cursor.getAttribute('data-time');
  await page.waitForTimeout(100);
  await expect(cursor).toHaveAttribute('data-time', paused);
  await page.setViewportSize({ width: 1300, height: 1000 });
  await expect(cursor).toHaveAttribute('data-time', paused);
  await button.click();
  await expect(cursor).toHaveAttribute('data-measure', '1');
  expect((await cursor.boundingBox()).y).toBeGreaterThan(initial.y);
  await page.locator('.score-sheet').screenshot({ path: '/tmp/partitura-playback-cursor.png' });
  await expect(cursor).toHaveCount(0, { timeout: 5000 });
});

for (const staff of ['e', 'l']) {
  test(`play starts at the selected ${staff === 'e' ? 'upper' : 'lower'} note's onset, skipping its initial rest`, async ({ page }) => {
    await open(page, 'piano', {
      rows: [[[{ d: 'w', n: 35 }], [{ d: 'q', rest: true }, { d: 'q', n: 37 }, { d: 'h', n: 38 }]], [[{ d: 'w', n: 39 }]]],
      lower: { 0: [{ d: 'w', n: 28 }], 1: [{ d: 'q', rest: true }, { d: 'q', n: 28 }, { d: 'h', n: 29 }], 2: [{ d: 'w', n: 30 }] },
    });
    await enable(page);
    await page.locator(`[id="${staff}1-1"] .notehead`).click();
    // With the note still selected play would sound just that one; deselecting keeps its onset as the start.
    await page.keyboard.press('Escape');
    const button = page.locator('#scorePlayback');
    await button.click();
    const cursor = page.locator('.score-playback-cursor');
    await expect(cursor).toHaveAttribute('data-measure', '1');
    const timing = await page.evaluate(() => ({
      time: Number(document.querySelector('.score-playback-cursor').dataset.time),
      firstAttack: window.audioStarts[0].args[0] - window.playbackContext.currentTime,
      notes: window.audioStarts.length,
    }));
    expect(timing.time).toBeGreaterThanOrEqual(120);
    expect(timing.time).toBeLessThan(144);
    expect(timing.firstAttack).toBeLessThan(0.15);
    expect(timing.notes).toBe(6);
    await button.click();
    await page.locator(`[id="${staff}2-0"] .notehead`).click({ force: true });
    await page.keyboard.press('Escape');
    await button.click();
    await expect(cursor).toHaveAttribute('data-measure', '2');
    expect(Number(await cursor.getAttribute('data-time'))).toBeGreaterThanOrEqual(192);
  });
}

for (const staff of ['e', 'l']) {
  test(`play remembers the last ${staff} position after deselecting and seeks while playing`, async ({ page }) => {
    await open(page, 'piano', {
      rows: [[[{ d: 'w', n: 35 }], [{ d: 'w', n: 37 }], [{ d: 'w', n: 39 }]]],
      lower: { 0: [{ d: 'w', n: 28 }], 1: [{ d: 'w', n: 29 }], 2: [{ d: 'w', n: 30 }] },
      tools: { playback: true },
    });
    const button = page.locator('#scorePlayback');
    const cursor = page.locator('.score-playback-cursor');
    await page.locator(`[id="${staff}1-0"] .notehead`).click({ force: true });
    await page.keyboard.press('Escape');
    await expect(page.locator('g.note.is-selected')).toHaveCount(0);
    await button.click();
    await expect(cursor).toHaveAttribute('data-measure', '1');
    expect(await page.evaluate(() => window.audioStarts.length)).toBe(4);
    await page.evaluate(() => { window.audioStarts = []; });
    await page.locator(`[id="${staff}0-0"] .notehead`).click({ force: true });
    await expect(button).toHaveAccessibleName('Pausar');
    await expect(cursor).toHaveAttribute('data-measure', '0');
    expect(await page.evaluate(() => window.audioStarts.length)).toBe(6);
    // Clicking empty staff space also seeks, without needing a selected note.
    await page.evaluate(() => { window.audioStarts = []; });
    const line = page.locator('[id="m2"] > g.staff > path').first();
    const box = await line.boundingBox();
    await page.mouse.click(box.x + box.width * 0.8, box.y + 5);
    await expect(button).toHaveAccessibleName('Pausar');
    await expect(cursor).toHaveAttribute('data-measure', '2');
    expect(await page.evaluate(() => window.audioStarts.length)).toBe(2);
    await button.click();
    await expect(button).toHaveAccessibleName('Reproducir');
    const paused = Number(await cursor.getAttribute('data-time'));
    await button.click();
    // Resuming is asynchronous: until it plays, the cursor still holds the paused time.
    await expect(button).toHaveAccessibleName('Pausar');
    expect(Number(await cursor.getAttribute('data-time'))).toBeGreaterThanOrEqual(paused);
    await button.click();
    await page.locator(`[id="${staff}1-0"] .notehead`).click({ force: true });
    await page.keyboard.press('Escape');
    await button.click();
    await expect(cursor).toHaveAttribute('data-measure', '1');
  });
}

test('neutral clicks keep the cursor at the exact playback position after waiting and resizing', async ({ page }) => {
  await open(page, 'piano', {
    rows: [[[{ d: 'q', n: 35 }, { d: 'q', n: 37 }, { d: 'h', n: 38 }]]],
    tools: { playback: true }, tempo: 60,
  });
  const hint = page.locator('.score-playback-hint');
  const head = page.locator('[id="e0-1"] .notehead');
  await head.click();
  await expect(hint).toHaveCount(0);
  const before = await page.locator('[id="e0-0"] .notehead').boundingBox();
  const after = await head.boundingBox();
  const staff = await page.locator('[id="m0"] > g.staff > path').first().boundingBox();
  const x = (before.x + before.width / 2 + after.x + after.width / 2) / 2;
  await page.mouse.click(x, staff.y - 15);
  await expect(hint).toHaveCount(1);
  expect((await hint.boundingBox()).x + 1).toBeCloseTo(x, 0);
  await page.waitForTimeout(1100);
  await expect(hint).toBeVisible();
  expect(await hint.evaluate((node) => Number(getComputedStyle(node).opacity))).toBeCloseTo(0.8);
  // The score is redrawn a moment after a resize (debounced): wait for it, so nothing is measured on a detached staff.
  await page.locator('[id="m0"]').evaluate((node) => { node.dataset.beforeResize = '1'; });
  await page.setViewportSize({ width: 1300, height: 1000 });
  await expect(page.locator('[id="m0"]:not([data-before-resize])')).toHaveCount(1);
  await expect(hint).toBeVisible();
  await page.locator('#scorePlayback').click();
  const cursor = page.locator('.score-playback-cursor');
  await expect(cursor).toHaveCount(1);
  const time = Number(await cursor.getAttribute('data-time'));
  expect(time).toBeGreaterThanOrEqual(11);
  expect(time).toBeLessThan(20);
  await expect(hint).toHaveCount(0);
  await head.click({ force: true });
  expect(Number(await cursor.getAttribute('data-time'))).toBeGreaterThanOrEqual(24);
  expect(Number(await cursor.getAttribute('data-time'))).toBeLessThan(32);
  await expect(hint).toHaveCount(0);
  await page.locator('#scorePlayback').click();
  const a = await head.boundingBox();
  const b = await page.locator('[id="e0-2"] .notehead').boundingBox();
  const line = await page.locator('[id="m0"] > g.staff > path').first().boundingBox();
  await page.mouse.click((a.x + a.width / 2 + b.x + b.width / 2) / 2, line.y - 15);
  await expect(hint).toHaveCount(1);
  await page.locator('#scorePlayback').click();
  await expect(hint).toHaveCount(0);
  await expect(page.locator('#scorePlayback')).toHaveAccessibleName('Pausar');
  expect(Number(await cursor.getAttribute('data-time'))).toBeGreaterThanOrEqual(35);
  expect(Number(await cursor.getAttribute('data-time'))).toBeLessThan(44);
});

test('space enables playback and then toggles it outside text fields', async ({ page }) => {
  await open(page);
  const stage = page.locator('#scoreStage');
  const button = page.locator('#scorePlayback');
  await stage.focus();
  await page.keyboard.press('Space');
  await expect(button).toHaveAccessibleName('Pausar');
  await page.keyboard.press('Space');
  await expect(button).toHaveAccessibleName('Reproducir');
  await page.locator('input').first().focus();
  await page.keyboard.press('Space');
  await expect(button).toHaveAccessibleName('Reproducir');
  await stage.focus();
  await page.keyboard.press('Space');
  await expect(button).toHaveAccessibleName('Pausar');
});

test('enter rewinds playback to the start only with nothing selected', async ({ page }) => {
  await open(page);
  await enable(page);
  const stage = page.locator('#scoreStage');
  const cursor = page.locator('.score-playback-cursor');
  await stage.focus();
  await page.keyboard.press('Space');
  await expect(page.locator('#scorePlayback')).toHaveAccessibleName('Pausar');
  await page.waitForTimeout(600);
  await page.keyboard.press('Enter');
  await expect(page.locator('#scorePlayback')).toHaveAccessibleName('Pausar');
  expect(Number(await cursor.getAttribute('data-time'))).toBeLessThan(5);
  await page.keyboard.press('Space');
  await expect(page.locator('#scorePlayback')).toHaveAccessibleName('Reproducir');
  await page.keyboard.press('Enter');
  await expect(page.locator('.score-playback-hint')).toHaveCount(1);
});

for (const instrument of ['piano', 'guitar']) {
  test(`${instrument}: lazy samples, real decoded audio, pause/resume and end`, async ({ page }) => {
    const audioRequests = [];
    const playerRequests = [];
    const errors = [];
    page.on('request', (request) => { if (request.url().includes('/audio/')) audioRequests.push(request.url()); });
    page.on('request', (request) => { if (request.url().includes('score-playback')) playerRequests.push(request.url()); });
    page.on('pageerror', (error) => errors.push(error.message));
    await open(page, instrument);
    // Once playback is on, the editor preloads the active sound when the browser is idle. Here it never is, so the
    // samples can only come from pressing play.
    await page.evaluate(() => { window.requestIdleCallback = () => 0; });
    await expect(page.locator('#scorePlayback')).toBeHidden();
    expect(audioRequests).toHaveLength(0);
    await enable(page);
    expect(audioRequests).toHaveLength(0);
    expect(playerRequests).toHaveLength(0);
    const button = page.locator('#scorePlayback');
    await expect(button).toHaveAccessibleName('Reproducir');
    await button.click();
    await expect(button).toHaveAccessibleName('Pausar');
    expect(audioRequests).toHaveLength(1);
    expect(audioRequests[0]).toContain(`/${instrument}.json`);
    const starts = await page.evaluate(() => window.audioStarts);
    expect(starts).toHaveLength(instrument === 'piano' ? 2 : 1);
    expect(starts.every((source) => source.length > 0)).toBe(true);
    await page.waitForFunction(() => window.playbackContext.currentTime > window.audioStarts[0].args[0] + 0.15);
    await button.click();
    await expect(button).toHaveAccessibleName('Reproducir');
    await button.click();
    await expect(button).toHaveAccessibleName('Pausar');
    const resumed = await page.evaluate(() => window.audioStarts.at(-1).args[1]);
    expect(resumed).toBeGreaterThan(0);
    expect(audioRequests).toHaveLength(1);
    await expect(button).toHaveAccessibleName('Reproducir', { timeout: 5000 });
    expect(errors).toEqual([]);
  });
}

for (const [sound, file] of [[undefined, 'choir-chorale'], ['ah', 'choir-ah'], ['oh', 'choir-oh'], ['mm', 'choir-oh']]) test(`voices (${sound || 'default'}): plays the choir samples`, async ({ page }) => {
  const audioRequests = [];
  page.on('request', (request) => { if (request.url().includes('/audio/')) audioRequests.push(request.url()); });
  await page.addInitScript((sound) => {
    if (!sessionStorage.getItem('playbackFixture')) localStorage.setItem('scoreEditor.tabs.v1', JSON.stringify({ active: 0, scores: [{
      instrument: 'voices', parts: 2, sound, meter: '4/4', clef: 'treble', fifths: 0, tempo: 120,
      rows: [[[{ d: 'w', n: 35 }]]], lower: { 0: [{ d: 'w', n: 28 }] }, tools: { playback: true },
    }] }));
    sessionStorage.setItem('playbackFixture', '1');
  }, sound);
  await asPro(page);
  await page.goto('/es/');
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  const button = page.locator('#scorePlayback');
  await button.click();
  await expect(button).toHaveAccessibleName('Pausar');
  expect(audioRequests).toHaveLength(1);
  expect(audioRequests[0]).toContain(`/${file}.json`);
});

test('voices: the Ajustes sound selector defaults to Chorale, is voices-only and drives the samples', async ({ page }) => {
  const audioRequests = [];
  page.on('request', (request) => { if (request.url().includes('/audio/')) audioRequests.push(request.url()); });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('playbackFixture')) localStorage.setItem('scoreEditor.tabs.v1', JSON.stringify({ active: 0, scores: [{
      instrument: 'voices', parts: 2, meter: '4/4', clef: 'treble', fifths: 0, tempo: 120,
      rows: [[[{ d: 'w', n: 35 }]]], lower: { 0: [{ d: 'w', n: 28 }] }, tools: { playback: true },
    }] }));
    sessionStorage.setItem('playbackFixture', '1');
  });
  await asPro(page);
  await page.goto('/es/');
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  // The editor preloads only the active sound while idle. Each preload is awaited, so the list of requests is exact.
  const files = () => audioRequests.map((url) => url.split('/').at(-1));
  await expect.poll(files).toEqual(['choir-chorale.json']);
  await page.locator('#scoreSettingsToggle').click();
  await expect(page.getByRole('radio', { name: 'Chorale', exact: true })).toBeChecked();
  await page.locator('label:has(input[name="scoreInstrument"][value="piano"])').click();
  await expect(page.getByRole('radio', { name: 'Oh', exact: true })).toBeHidden();
  await expect.poll(files).toEqual(['choir-chorale.json', 'piano.json']);
  await page.locator('.score-settings-radio').filter({ hasText: /^Voces$/ }).click();
  await page.locator('.score-settings-radio').filter({ hasText: /^Oh$/ }).click();
  await page.keyboard.press('Escape');
  await page.locator('#scorePlayback').click();
  await expect(page.locator('#scorePlayback')).toHaveAccessibleName('Pausar');
  expect(files()).toEqual(['choir-chorale.json', 'piano.json', 'choir-oh.json']);
});

test('playback preference persists; disabling or changing document cancels audio', async ({ page }) => {
  await open(page);
  await enable(page);
  await page.evaluate(() => window.ScoreStore.flush());
  await page.reload();
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  const button = page.locator('#scorePlayback');
  await expect(button).toBeVisible();
  await button.click();
  await expect(button).toHaveAccessibleName('Pausar');
  await page.locator('#scoreSettingsToggle').click();
  await page.getByRole('checkbox', { name: 'Reproducción', exact: true }).uncheck();
  await expect(button).toBeHidden();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await page.getByRole('checkbox', { name: 'Reproducción', exact: true }).check();
  await page.keyboard.press('Escape');
  await button.click();
  await expect(button).toHaveAccessibleName('Pausar');
  await page.locator('#scoreNewTab').click();
  await expect(button).toBeHidden();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
});

test('a failed sound download can be retried', async ({ page }) => {
  await open(page);
  // Before enabling playback, or the idle preload could download the sound first.
  await page.route('**/audio/**', (route) => route.fulfill({ status: 503, body: '' }));
  await enable(page);
  const button = page.locator('#scorePlayback');
  await button.click();
  await expect(button).toHaveAccessibleName('Reproducir');
  await expect(button).toBeEnabled();
  await page.unroute('**/audio/**');
  await button.click();
  await expect(button).toHaveAccessibleName('Pausar');
});

test('changing instrument while sounds load prevents stale playback', async ({ page }) => {
  await open(page);
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  // Before enabling playback, or the idle preload could download the sound first.
  await page.route('**/audio/**', async (route) => { await pending; await route.continue(); });
  await enable(page);
  const button = page.locator('#scorePlayback');
  try {
    await button.click();
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await page.locator('#scoreSettingsToggle').click();
    await page.locator('label:has(input[name="scoreInstrument"][value="guitar"])').click();
  } finally { release(); }
  await expect(button).toHaveAttribute('aria-busy', 'false');
  await expect(button).toHaveAccessibleName('Reproducir');
  expect(await page.evaluate(() => window.audioStarts)).toEqual([]);
});

test('changing choir sound keeps playing at the current position while new samples load', async ({ page }) => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  await page.route('**/choir-oh.json', async (route) => { await pending; await route.continue(); });
  await open(page, 'voices', { parts: 2, tempo: 30, tools: { playback: true } });
  const button = page.locator('#scorePlayback');
  await button.click();
  await expect(button).toHaveAccessibleName('Pausar');
  await page.waitForFunction(() => Number(document.querySelector('.score-playback-cursor')?.dataset.time) > 2);
  await page.locator('#scoreSettingsToggle').click();
  await expect(page.locator('input[name="scoreSound"]')).toHaveCount(11);
  await expect(page.getByRole('radio', { name: 'Uh', exact: true })).toHaveValue('mm');
  const before = await page.locator('.score-playback-cursor').getAttribute('data-time');
  await page.getByRole('radio', { name: 'Oh', exact: true }).check();
  await expect(button).toHaveAccessibleName('Pausar');
  await page.waitForFunction((before) => Number(document.querySelector('.score-playback-cursor')?.dataset.time) > Number(before) + 1, before);
  expect(await page.evaluate(() => window.audioStarts.length)).toBe(2);
  release();
  await page.waitForFunction(() => window.audioStarts.length === 4);
  await expect(button).toHaveAccessibleName('Pausar');
  expect(await page.evaluate(() => window.audioStarts[2].args[1])).toBeGreaterThan(0.2);
  expect(Number(await page.locator('.score-playback-cursor').getAttribute('data-time'))).toBeGreaterThan(Number(before));
  await page.getByRole('radio', { name: 'Uh', exact: true }).check();
  await page.waitForFunction(() => window.audioStarts.length === 6);
  await expect(button).toHaveAccessibleName('Pausar');
});

test('changing choir sound during pause keeps the position and resumes with the new sound', async ({ page }) => {
  await open(page, 'voices', { parts: 2, tempo: 30, tools: { playback: true } });
  const button = page.locator('#scorePlayback');
  await button.click();
  await expect(button).toHaveAccessibleName('Pausar');
  await page.waitForFunction(() => Number(document.querySelector('.score-playback-cursor')?.dataset.time) > 2);
  await button.click();
  const before = await page.locator('.score-playback-cursor').getAttribute('data-time');
  await page.locator('#scoreSettingsToggle').click();
  await page.getByRole('radio', { name: 'Uh', exact: true }).check();
  await expect(button).toHaveAccessibleName('Reproducir');
  await page.keyboard.press('Escape');
  await button.click();
  await expect(button).toHaveAccessibleName('Pausar');
  await page.waitForFunction(() => window.audioStarts.length === 4);
  expect(Number(await page.locator('.score-playback-cursor').getAttribute('data-time'))).toBeGreaterThanOrEqual(Number(before));
  expect(await page.evaluate(() => window.audioStarts[2].args[1])).toBeGreaterThan(0.2);
});

for (const paused of [false, true]) test(`changing tempo preserves the musical position while ${paused ? 'paused' : 'playing'}`, async ({ page }) => {
  await open(page, 'piano', { tempo: 30, tools: { playback: true } });
  const button = page.locator('#scorePlayback');
  const cursor = page.locator('.score-playback-cursor');
  await button.click();
  await expect(button).toHaveAccessibleName('Pausar');
  await page.waitForFunction(() => Number(document.querySelector('.score-playback-cursor')?.dataset.time) > 4);
  if (paused) await button.click();
  await page.locator('#scoreSettingsToggle').click();
  const before = Number(await cursor.getAttribute('data-time'));
  await page.getByRole('slider', { name: /Tempo/ }).fill('60');
  await expect(button).toHaveAccessibleName(paused ? 'Reproducir' : 'Pausar', { timeout: 1000 });
  await expect(cursor).toHaveCount(1, { timeout: 1000 });
  const after = Number(await cursor.getAttribute('data-time'));
  expect(after).toBeGreaterThanOrEqual(before - 0.5);
  expect(after).toBeLessThan(before + 8);
  if (paused) {
    await page.keyboard.press('Escape');
    await button.click();
    await expect(button).toHaveAccessibleName('Pausar');
  }
  await page.waitForFunction(() => window.audioStarts.length === 4);
  // Audio is rescheduled with the new tempo, from the same point in the score.
  const offset = await page.evaluate(() => window.audioStarts[2].args[1]);
  expect(offset).toBeGreaterThanOrEqual(before / 24 - 0.1);
  expect(offset).toBeLessThan(before / 24 + 0.5);
  const start = Number(await cursor.getAttribute('data-time'));
  await page.waitForTimeout(300);
  const advanced = Number(await cursor.getAttribute('data-time')) - start;
  expect(advanced).toBeGreaterThan(5);
  expect(advanced).toBeLessThan(10);
});

test('the tempo slider changes the sound while dragging, without waiting for release', async ({ page }) => {
  await open(page, 'piano', {
    rows: [[[{ d: 'q', n: 35 }, { d: 'q', n: 37 }, { d: 'h', n: 38 }]]], tools: { playback: true }, tempo: 60,
  });
  const play = page.locator('#scorePlayback');
  await play.click();
  await expect(play).toHaveAccessibleName('Pausar');
  await page.locator('#scoreSettingsToggle').click();
  await page.evaluate(() => { window.audioStarts = []; });
  // Only `input` events (a drag in progress): no `change`.
  await page.getByRole('slider', { name: /Tempo/ }).evaluate((slider) => {
    slider.value = '200';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect.poll(() => page.evaluate(() => window.audioStarts.length)).toBeGreaterThan(0);
  await expect(play).toHaveAccessibleName('Pausar');
});

test('tempo changes while samples load use the latest tempo without cancelling play', async ({ page }) => {
  let release;
  const pending = new Promise((resolve) => { release = resolve; });
  await page.route('**/audio/**', async (route) => { await pending; await route.continue(); });
  await open(page, 'piano', { tempo: 30, tools: { playback: true } });
  const button = page.locator('#scorePlayback');
  try {
    await button.click();
    await expect(button).toHaveAttribute('aria-busy', 'true');
    await page.locator('#scoreSettingsToggle').click();
    await page.getByRole('slider', { name: /Tempo/ }).fill('60');
    await expect(button).toHaveAttribute('aria-busy', 'true');
  } finally { release(); }
  await expect(button).toHaveAccessibleName('Pausar');
  const cursor = page.locator('.score-playback-cursor');
  const start = Number(await cursor.getAttribute('data-time'));
  await page.waitForTimeout(300);
  const advanced = Number(await cursor.getAttribute('data-time')) - start;
  expect(advanced).toBeGreaterThan(5);
  expect(advanced).toBeLessThan(10);
});

test('an overfull bar plays every note in full before the next bar, and the playhead crosses it', async ({ page }) => {
  const e = (n) => ({ d: 'e', n });
  await open(page, 'guitar', { meter: '6/8', tempo: 120, lower: undefined, rows: [[
    [e(36), e(35), e(34), { d: 'q', n: 33 }, e(34), e(35)], [e(36), e(36), e(39)],
  ]] });
  await enable(page);
  await page.locator('#scorePlayback').click();
  await expect.poll(() => page.evaluate(() => window.audioStarts.length)).toBe(9);
  const starts = await page.evaluate(() => window.audioStarts.map(({ args }) => args[0]));
  const offsets = starts.map((start) => +(start - starts[0]).toFixed(2));
  expect(offsets).toEqual([0, 0.25, 0.5, 0.75, 1.25, 1.5, 1.75, 2, 2.25]);
  // The extra eighth (divisions 72 to 84) still belongs to the first bar.
  const seen = await page.evaluate(async () => {
    const marks = [];
    while (marks.length < 400) {
      const cursor = document.querySelector('.score-playback-cursor');
      if (cursor) marks.push([Number(cursor.dataset.time), cursor.dataset.measure]);
      if (marks.at(-1)?.[0] > 90) break;
      await new Promise(requestAnimationFrame);
    }
    return marks;
  });
  const extra = seen.filter(([time]) => time >= 72 && time < 84);
  expect(extra.length).toBeGreaterThan(0);
  expect(extra.every(([, measure]) => measure === '0')).toBe(true);
  expect(seen.at(-1)[1]).toBe('1');
});
