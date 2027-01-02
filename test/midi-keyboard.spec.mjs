import { test, expect } from '@playwright/test';

// A keyboard the test plays: `key(midi, heldMs)` and `chord(midis, heldMs)`, with the time stamps of a real one.
async function open(page, { permission = 'prompt', deny = false, scores } = {}) {
  await page.addInitScript(({ permission, deny, scores }) => {
    if (scores && !sessionStorage.getItem('fixture')) localStorage.setItem('scoreEditor.tabs.v1', JSON.stringify({ active: 0, scores }));
    sessionStorage.setItem('fixture', '1');
    const input = { name: 'Test Keys', state: 'connected', onmidimessage: null };
    const access = { inputs: new Map([['1', input]]), onstatechange: null };
    window.midiRequests = 0;
    Object.defineProperty(navigator, 'requestMIDIAccess', { configurable: true, value: async () => {
      window.midiRequests += 1;
      if (deny) throw new DOMException('no', 'NotAllowedError');
      return access;
    } });
    const query = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (what) => (what.name === 'midi' ? Promise.resolve({ state: permission }) : query(what));
    let now = 1000;
    window.chord = (midis, ms) => {
      midis.forEach((midi) => input.onmidimessage?.({ data: [0x90, midi, 90], timeStamp: now }));
      now += ms;
      midis.forEach((midi) => input.onmidimessage?.({ data: [0x80, midi, 0], timeStamp: now }));
      now += 5000; // the time between keys does not count
    };
    window.key = (midi, ms) => window.chord([midi], ms);
    window.plug = (on) => { input.state = on ? 'connected' : 'disconnected'; access.onstatechange?.({}); };
  }, { permission, deny, scores });
  await page.goto('/es/');
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
}
const figures = (page, mi) => page.evaluate((mi) => window.ScoreModel.measures(window.scoreEditor.score)[mi].map((ev) => ev.d + (ev.dot ? '.' : '') + ev.n), mi);

test('the browser is only asked on a click; then the MIDI dot turns green and keys write in the first measure', async ({ page }) => {
  await open(page);
  const badge = page.locator('#midiStatus');
  expect(await page.evaluate(() => window.midiRequests)).toBe(0);
  await expect(badge).toBeVisible();
  await expect(badge.locator('.corner-dot')).toHaveCSS('background-color', 'rgb(180, 184, 194)');
  await badge.click();
  await expect(badge).toHaveClass(/is-connected/);
  await expect(badge).toHaveAccessibleName('Teclado MIDI conectado: Test Keys');
  await expect(badge.locator('.corner-dot')).toHaveCSS('background-color', 'rgb(47, 163, 90)');

  await page.evaluate(() => { window.key(60, 500); window.key(62, 250); window.chord([64, 67], 1000); });
  expect(await figures(page, 0)).toEqual(['q35', 'e36', 'h37', 'h39']);
  await expect(page.locator('#scoreStage [id="e0-3"]')).toHaveCount(1);
  await expect(page.locator('#saveStatus')).toHaveText('Guardado');
  const [midi, saved] = [await badge.boundingBox(), await page.locator('#saveStatus').boundingBox()];
  const beta = await page.locator('#betaOpen').boundingBox();
  expect(Math.abs(saved.y + saved.height / 2 - beta.y - beta.height / 2)).toBeLessThan(1); // level with Beta
  expect(midi.y + midi.height).toBeLessThanOrEqual(saved.y);

  // Undo takes back the last chord and the next key goes to its place.
  await page.keyboard.press('Control+z');
  await page.evaluate(() => window.key(65, 500));
  expect(await figures(page, 0)).toEqual(['q35', 'e36', 'q38']);
  // Delete removes the note just written, not the measure.
  await page.locator('#scoreStage').focus();
  await page.keyboard.press('Delete');
  expect(await figures(page, 0)).toEqual(['q35', 'e36']);

  await page.evaluate(() => window.plug(false));
  await expect(badge).not.toHaveClass(/is-connected/);
});

test('with the permission already given it connects on load, and the chosen measure is the one written', async ({ page }) => {
  await open(page, { permission: 'granted' });
  await expect(page.locator('#midiStatus')).toHaveClass(/is-connected/);
  const box = await page.locator('#scoreStage [id="m2"] g.staff').first().boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.evaluate(() => { window.key(60, 500); window.key(62, 500); });
  expect(await figures(page, 2)).toEqual(['q35', 'q36']);
  expect(await figures(page, 0)).toEqual([]);
  await page.keyboard.press('Control+z');
  await page.evaluate(() => window.key(64, 500));
  expect(await figures(page, 2)).toEqual(['q35', 'q37']);
});

test('a refused permission leaves the dot grey and says so', async ({ page }) => {
  await open(page, { deny: true });
  await page.locator('#midiStatus').click();
  await expect(page.getByText('El navegador no dio permiso').first()).toBeVisible();
  await expect(page.locator('#midiStatus')).not.toHaveClass(/is-connected/);
});

test('keys harmonize the chosen note and move on along the melody; undo goes back to it', async ({ page }) => {
  await open(page, { permission: 'granted', scores: [{ instrument: 'piano', meter: '4/4', clef: 'treble', rows: [[[{ d: 'q', n: 42 }, { d: 'h', rest: true }, { d: 'q', n: 43 }], [{ d: 'w', n: 44 }]]] }] });
  const lower = () => page.evaluate(() => window.ScoreModel.measures(window.scoreEditor.score).flatMap((m) => m.filter((ev) => ev.v === 2).map((ev) => ev.d + ev.n)));
  const chosen = () => page.evaluate(() => [...document.querySelectorAll('#scoreStage .is-selected')].map((node) => node.id).join());
  await page.locator('[id="e0-0"] .notehead').click();
  await page.evaluate(() => window.key(69, 90)); // a short tap: the figure is the melody's
  expect(await lower()).toEqual(['q40']);
  expect(await chosen()).toBe('e0-3');
  await page.evaluate(() => window.key(70, 90));
  expect(await chosen()).toBe('e1-0');
  await page.keyboard.press('Control+z');
  expect(await chosen()).toBe('e0-3');
  await page.evaluate(() => { window.key(71, 90); window.key(72, 90); });
  expect(await lower()).toEqual(['q40', 'q41', 'w42']);
  expect(await chosen()).toBe('');
});

test('notes written one after another continue the line; choosing one again harmonizes it', async ({ page }) => {
  await open(page, { permission: 'granted' });
  await page.evaluate(() => { window.key(72, 500); window.key(74, 500); });
  expect(await figures(page, 0)).toEqual(['q42', 'q43']);
  await page.locator('[id="e0-0"] .notehead').click();
  await page.evaluate(() => { window.key(64, 500); window.key(65, 500); });
  expect(await figures(page, 0)).toEqual(['q42', 'q37', 'q43', 'q38']);
});
