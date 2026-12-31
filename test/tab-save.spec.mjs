// Moving around the tabs saves where one is, not an edit: the score keeps its `updated`, nothing says «Guardando…»,
// and with an account an old copy open elsewhere cannot overwrite newer work by just being looked at.
import { test, expect } from '@playwright/test';
import { asPro } from './pro.mjs';

async function open(page, url) {
  await page.goto(url);
  await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
  await page.waitForFunction(() => window.scoreEditor && document.querySelector('.score-doc-tab-input'));
}

const localTabs = (page) => page.evaluate(() => new Promise((resolve) => {
  const req = indexedDB.open('partitura', 1);
  req.onsuccess = () => {
    const get = req.result.transaction('workspace').objectStore('workspace').get('tabs');
    get.onsuccess = () => { resolve(get.result || null); req.result.close(); };
  };
}));

// Records every state the autosave status goes through.
const watchStatus = (page) => page.evaluate(() => {
  const status = document.getElementById('saveStatus');
  status.textContent = '';
  delete status.dataset.state;
  window.states = [];
  new MutationObserver(() => window.states.push(status.dataset.state)).observe(status, { attributes: true, childList: true });
});

const tab = (page, title) => page.locator('button.score-doc-tab, .score-doc-tab-label').filter({ hasText: title });

test('switching tabs saves the active tab, without marking the score as edited', async ({ page }) => {
  await open(page, '/es/');
  await page.locator('#scoreTitle').fill('Uno');
  await page.locator('#scoreNewTab').click();
  await page.locator('#scoreTitle').fill('Dos');
  await page.waitForTimeout(800);
  await page.reload();
  await open(page, page.url());
  const before = await localTabs(page);
  expect(before.active).toBe(1);

  await watchStatus(page);
  await tab(page, 'Uno').click();
  await expect.poll(async () => (await localTabs(page)).active).toBe(0);
  await tab(page, 'Dos').click();
  await tab(page, 'Uno').click();
  await page.waitForTimeout(800);
  const after = await localTabs(page);
  expect(after.active).toBe(0);
  expect(after.scores.map((one) => one.updated)).toEqual(before.scores.map((one) => one.updated));
  expect(await page.evaluate(() => window.states)).toEqual([]);

  // An edit still counts, and says so.
  await page.locator('#scoreTitle').fill('Uno editado');
  await expect(page.locator('#saveStatus')).toHaveAttribute('data-state', 'saved');
  expect(await page.evaluate(() => window.states)).toContain('saving');
  const edited = await localTabs(page);
  expect(edited.scores[0].updated).toBeGreaterThan(before.scores[0].updated);
  expect(edited.scores[1].updated).toBe(before.scores[1].updated);
});

test('drawing a score with notes is not an edit, whatever the instrument', async ({ page }) => {
  await asPro(page);
  await open(page, '/es/');
  const note = { d: 'q', n: 67 };
  const measure = (at) => [{ ...note, at }];
  const titles = ['Piano', 'Guitarra', 'Coro'];
  for (const [index, instrument] of ['piano', 'guitar', 'voices'].entries()) {
    if (index) await page.locator('#scoreNewTab').click();
    await page.evaluate((data) => window.scoreEditor.apply(data), {
      instrument, rows: [[measure(0), measure(24)]], lower: { 0: measure(48) }, tools: { voices: true, intervals: true },
    });
    await page.locator('#scoreTitle').fill(titles[index]);
  }
  await page.waitForTimeout(800);
  await page.reload();
  await open(page, page.url());
  const before = (await localTabs(page)).scores.map((one) => one.updated);
  await watchStatus(page);
  for (const title of [...titles, ...titles]) {
    await tab(page, title).or(page.locator('.score-doc-tab.is-active').filter({ hasText: title })).first().click();
    await page.waitForTimeout(400);
  }
  await page.waitForTimeout(800);
  expect((await localTabs(page)).scores.map((one) => one.updated)).toEqual(before);
  expect(await page.evaluate(() => window.states)).toEqual([]);
});

// A stand-in for the Worker, shared by both computers, with its last-write-wins rule.
function fakeCloud() {
  const scores = new Map();
  const workspace = { activeUid: 'aaaaaaaa', order: ['aaaaaaaa', 'bbbbbbbb'], folders: [] };
  for (const [uid, title] of [['aaaaaaaa', 'Uno'], ['bbbbbbbb', 'Dos']]) scores.set(uid, { data: { uid, title, rows: [[]] }, updated: 1000 });
  const puts = [];
  async function serve(context) {
    await context.addInitScript(() => { document.cookie = 'pa=1; path=/'; });
    await context.route('**/api/**', (route) => {
      const request = route.request();
      const path = new URL(request.url()).pathname;
      const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      if (path === '/api/me') return json({ user: { id: 'u1', email: 'a@example.com', name: 'A', image: null }, migrated: true });
      if (path === '/api/workspace' && request.method() === 'GET') {
        const list = workspace.order.map((uid) => Object.assign({}, scores.get(uid).data, { uid, updated: scores.get(uid).updated }));
        return json({ active: Math.max(0, workspace.order.indexOf(workspace.activeUid)), scores: list, folders: [] });
      }
      if (path === '/api/workspace') { Object.assign(workspace, request.postDataJSON()); return json({}); }
      const uid = path.split('/').pop();
      const { data, updated } = request.postDataJSON();
      puts.push(uid);
      if (updated < scores.get(uid).updated) return json({ error: 'stale' }, 409);
      scores.set(uid, { data, updated });
      return json({ uid, updated });
    });
  }
  return { scores, workspace, puts, serve };
}

test('a computer with an old copy does not overwrite newer work by switching to it', async ({ browser }) => {
  const cloud = fakeCloud();
  const computer = async () => {
    const context = await browser.newContext();
    await cloud.serve(context);
    const page = await context.newPage();
    await open(page, '/es/');
    return page;
  };
  const stale = await computer(); // opens on «Uno», holding the old «Dos»
  const other = await computer();
  await tab(other, 'Dos').click();
  await other.locator('#scoreTitle').fill('Dos, trabajado en la otra compu');
  await expect.poll(() => cloud.scores.get('bbbbbbbb').data.title).toBe('Dos, trabajado en la otra compu');

  cloud.puts.length = 0;
  await watchStatus(stale);
  await tab(stale, 'Dos').click();
  await expect.poll(() => cloud.workspace.activeUid).toBe('bbbbbbbb');
  await stale.waitForTimeout(800);
  expect(cloud.puts).toEqual([]);
  expect(cloud.scores.get('bbbbbbbb').data.title).toBe('Dos, trabajado en la otra compu');
  expect(await stale.evaluate(() => window.states)).toEqual([]);
  await stale.context().close();
  await other.context().close();
});
