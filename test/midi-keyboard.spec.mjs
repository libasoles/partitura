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

test('the browser is only asked from Ajustes; then MIDI shows its green dot and keys write in the first measure', async ({ page }) => {
  await open(page);
  const badge = page.locator('#midiStatus');
  expect(await page.evaluate(() => window.midiRequests)).toBe(0);
  await expect(badge).toBeHidden();
  await page.locator('#scoreSettingsToggle').click();
  await page.getByLabel('Teclado MIDI', { exact: true }).check();
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText('MIDI');
  await expect(badge.locator('.midi-status-dot')).toHaveCSS('background-color', 'rgb(47, 163, 90)');
  await page.keyboard.press('Escape');

  await page.evaluate(() => { window.key(60, 500); window.key(62, 250); window.chord([64, 67], 1000); });
  expect(await figures(page, 0)).toEqual(['q35', 'e36', 'h37', 'h39']);
  await expect(page.locator('#scoreStage [id="e0-3"]')).toHaveCount(1);
  await expect(page.locator('#saveStatus')).toHaveText('Guardado');
  const [midi, saved] = [await badge.boundingBox(), await page.locator('#saveStatus').boundingBox()];
  expect(midi.y + midi.height).toBeLessThanOrEqual(saved.y); // its own line, both against the edge
  expect(Math.abs(midi.x + midi.width - saved.x - saved.width)).toBeLessThan(1);

  // Undo takes back the last chord and the next key goes to its place.
  await page.keyboard.press('Control+z');
  await page.evaluate(() => window.key(65, 500));
  expect(await figures(page, 0)).toEqual(['q35', 'e36', 'q38']);
  // Delete removes the note just written, not the measure.
  await page.locator('#scoreStage').focus();
  await page.keyboard.press('Delete');
  expect(await figures(page, 0)).toEqual(['q35', 'e36']);

  await page.evaluate(() => window.plug(false));
  await expect(badge).toBeHidden();
});

test('with the permission already given it connects on load, and the chosen measure is the one written', async ({ page }) => {
  await open(page, { permission: 'granted' });
  await expect(page.locator('#midiStatus')).toBeVisible();
  const box = await page.locator('#scoreStage [id="m2"] g.staff').first().boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.evaluate(() => { window.key(60, 500); window.key(62, 500); });
  expect(await figures(page, 2)).toEqual(['q35', 'q36']);
  expect(await figures(page, 0)).toEqual([]);
  await page.keyboard.press('Control+z');
  await page.evaluate(() => window.key(64, 500));
  expect(await figures(page, 2)).toEqual(['q35', 'q37']);
});

test('a refused permission leaves the option off and says so', async ({ page }) => {
  await open(page, { deny: true });
  await page.locator('#scoreSettingsToggle').click();
  const check = page.getByLabel('Teclado MIDI', { exact: true });
  await check.click();
  await expect(check).not.toBeChecked();
  await expect(page.getByText('El navegador no dio permiso').first()).toBeVisible();
  await expect(page.locator('#midiStatus')).toBeHidden();
});
