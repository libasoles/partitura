// Sharing a score by link: the header button (only with a session) and the read-only page of the link. The API is mocked;
// the Worker side is in worker-shares.test.mjs.
import { test, expect } from '@playwright/test';
import { createScoreModel } from '../src/client/score-model.js';

const M = createScoreModel({ grandStaff: true, choir: true });
const TOKEN = 'abcdefghijklmnopqrstuv';
const score = (title) => {
  const one = M.emptyScore();
  one.rows[0][0].push({ d: 'q', n: 30, at: 0 }, { d: 'q', n: 32, at: 24 });
  one.rows[2][3].push({ d: 'q', n: 30, at: 0 });
  return { ...one, title };
};
const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function api(page, { shared = null } = {}) {
  const calls = [];
  let token = null;
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    const method = request.method();
    calls.push(`${method} ${path}`);
    if (path.startsWith('/api/shared/')) return route.fulfill(shared ? json({ score: shared }) : json({ error: 'not_found' }, 404));
    if (path === '/api/me') return route.fulfill(json({ user: { id: 'u1', email: 'ana@example.com' }, migrated: true }));
    if (path === '/api/workspace' && method === 'GET') return route.fulfill(json({ active: 0, scores: [{ ...score('Primera'), uid: 'uno01', updated: 1 }], folders: [] }));
    if (path === '/api/scores/uno01/share') {
      if (method === 'POST') token = TOKEN;
      if (method === 'DELETE') token = null;
      return route.fulfill(json({ token }));
    }
    return route.fulfill(json({}));
  });
  return calls;
}

test('signed in: private by default, create the link, copy it and stop sharing', async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: 'pa', value: '1', url: baseURL }]);
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const calls = await api(page);
  await page.goto('/es/');
  const button = page.locator('#scoreShare');
  const popup = page.locator('#sharePopup');
  await button.click();
  await expect(popup).toContainText('Esta partitura es privada');
  await expect(page.locator('#shareUrl')).toBeHidden();
  expect(calls).not.toContain('POST /api/scores/uno01/share');

  await page.locator('#shareCreate').click();
  const link = `${baseURL}/es/s/?id=${TOKEN}`;
  await expect(page.locator('#shareUrl')).toHaveValue(link);
  await page.locator('#shareCopy').click();
  await expect(page.locator('#shareCopy')).toHaveClass(/is-copied/);
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  // The button closes its own popup, and opening it again shows the link that exists.
  await button.click();
  await expect(popup).toBeHidden();
  await button.click();
  await expect(page.locator('#shareUrl')).toHaveValue(link);

  await page.locator('#shareStop').click();
  await page.locator('.confirm-danger').click();
  await expect(popup).toContainText('Esta partitura es privada');
  expect(calls).toContain('DELETE /api/scores/uno01/share');
});

test('no share button without a session, nor on a demo', async ({ page, context, baseURL }) => {
  await page.goto('/es/?pro');
  await page.locator('#scoreStage:not([aria-busy]) g.staff').first().waitFor();
  await expect(page.locator('#scoreShare')).toBeHidden();
  await context.addCookies([{ name: 'pa', value: '1', url: baseURL }]);
  await api(page);
  await page.goto('/es/demos/canto-en-la-rama/');
  await page.locator('#scoreStage:not([aria-busy]) g.note').first().waitFor();
  await expect(page.locator('#scorePlayback')).toBeVisible();
  await expect(page.locator('#scoreShare')).toBeHidden();
});

for (const [name, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 800 }]]) {
  test(`${name}: a shared link is read and played, never edited nor saved`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const calls = await api(page, { shared: score('Compartida') });
    await page.goto(`/es/s/?id=${TOKEN}`);
    await page.locator('#scoreStage:not([aria-busy]) g.note').first().waitFor();
    await expect(page.locator('#scoreTitle')).toHaveValue('Compartida');
    await expect(page).toHaveTitle('Compartida | Partitura');
    await expect(page.locator('.brand')).toBeVisible();
    for (const hidden of ['.score-toolbar', '.score-doc-tabs', '.score-side', '.score-rows', '#scorePlayback', '#scoreAuthor', '#menuLoad']) await expect(page.locator(hidden)).toBeHidden();
    expect(await page.locator('meta[name=robots]').getAttribute('content')).toContain('noindex');

    // Selecting, writing, deleting and pasting do nothing.
    const content = () => page.evaluate(() => JSON.stringify(window.scoreEditor.score.rows));
    const before = await content();
    const box = await page.locator('#scoreStage').boundingBox();
    await page.mouse.move(box.x + 5, box.y + 5);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 5, box.y + 200, { steps: 4 });
    await page.mouse.up();
    await expect(page.locator('.score-marquee')).toHaveCount(0);
    for (const key of ['ControlOrMeta+a', 'Delete', 'ArrowUp', 'q', 'ControlOrMeta+z', 'ControlOrMeta+v']) await page.keyboard.press(key);
    await page.evaluate(() => {
      const data = new DataTransfer();
      data.setData('text/plain', JSON.stringify({ type: 'guitar-score-selection', version: 1, measures: [{ events: [{ d: 'q', n: 30, at: 0 }] }] }));
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    expect(await content()).toBe(before);

    await page.locator('#mobilePlay').click();
    await expect(page.locator('#mobilePlay')).toHaveAttribute('aria-pressed', 'true');
    expect(calls).toEqual([`GET /api/shared/${TOKEN}`]);
    expect(new URL(page.url()).search).toBe(`?id=${TOKEN}`);
    expect(errors).toEqual([]);
    // Nothing of it stays in this browser.
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.goto('/es/');
    if (name === 'desktop') await expect(page.locator('#scoreTitle')).not.toHaveValue('Compartida');
  });
}

test('a link that is not shared any more says so', async ({ page }) => {
  await api(page);
  await page.goto(`/es/s/?id=${TOKEN}`);
  await expect(page.locator('.shared-score')).toContainText('Puede que ya no esté compartida');
  await expect(page.locator('.score-editor')).toBeHidden();
  await expect(page.locator('#mobilePlay')).toBeHidden();
  await expect(page.locator('.shared-score__retry')).toBeHidden();
});
