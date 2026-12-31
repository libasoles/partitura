// Accounts and scores in the cloud (account-start.js, remote-storage.js, account-ui.js). Needs the Worker with its API
// (`cf dev` with DEV_MAGIC_LINKS=1, see docs/desarrollo.md); under `astro preview` there is no API and the file skips
// itself. Run it against the Worker with a config whose baseURL points there, e.g.:
//   npx playwright test -c <config con baseURL http://localhost:8788 y sin webServer> test/account.spec.mjs
import { test, expect } from '@playwright/test';

let available = false;
test.beforeAll(async ({ request }) => {
  try {
    const me = await request.get('/api/me');
    available = me.status() === 401 && (me.headers()['content-type'] || '').includes('json');
  } catch (e) {
    available = false;
  }
});

test.beforeEach(async ({ context }) => {
  test.skip(!available, 'needs the Worker API (cf dev with DEV_MAGIC_LINKS=1)');
  // The Worker limits email links per IP: each test comes from its own.
  await context.setExtraHTTPHeaders({ 'CF-Connecting-IP': `10.${rand(255)}.${rand(255)}.${rand(255)}` });
});

const rand = (n) => Math.floor(Math.random() * n);
const freshEmail = () => `cuenta-${Date.now()}-${rand(1e6)}@example.com`;

async function open(page, url) {
  await page.goto(url);
  await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
  await page.waitForFunction(() => window.scoreEditor && document.querySelector('.score-doc-tab-input'));
}

const tabTitles = (page) => page.evaluate(() => [...document.querySelectorAll('.score-doc-tab')].map((tab) => (tab.querySelector('input') ? tab.querySelector('input').value : tab.textContent).trim()));

const localTabs = (page) => page.evaluate(() => new Promise((resolve) => {
  const req = indexedDB.open('partitura', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('workspace');
  req.onsuccess = () => {
    const get = req.result.transaction('workspace').objectStore('workspace').get('tabs');
    get.onsuccess = () => { resolve(get.result || null); req.result.close(); };
  };
}));

const cloudTitles = async (page) => {
  const response = await page.request.get('/api/workspace');
  if (!response.ok()) return null;
  return (await response.json()).scores.map((one) => one.title);
};

async function writeScores(page, titles) {
  await page.locator('#scoreTitle').fill(titles[0]);
  for (const title of titles.slice(1)) {
    await page.locator('#scoreNewTab').click();
    await page.locator('#scoreTitle').fill(title);
  }
  await page.waitForTimeout(800); // debounced save
}

// The whole email-link flow through the dialog; lands back on the editor signed in.
async function signIn(page, email) {
  await page.locator('#accountSignIn').click();
  await page.locator('#accountEmailInput').fill(email);
  await page.locator('#accountSend').click();
  await expect(page.locator('#accountDialog [data-step="check"]')).toBeVisible(); // shown once the link is out
  const { url } = await (await page.request.get(`/api/dev/last-magic-link?email=${encodeURIComponent(email)}`)).json();
  await page.goto(url);
  await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
  await page.waitForFunction(() => window.scoreEditor && window.ScoreStore && document.querySelector('.score-doc-tab-input'));
  await expect(page).not.toHaveURL(/auth=/);
}

async function signOut(page) {
  await page.locator('#accountToggle').click();
  await Promise.all([page.waitForEvent('load'), page.locator('#accountSignOut').click()]);
  await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
  await page.waitForFunction(() => window.scoreEditor && document.querySelector('.score-doc-tab-input'));
}

test('sign-up moves the scores of this browser to the account and deletes the local copy', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await open(page, '/es/');
  await expect(page.locator('#accountSignIn')).toBeVisible();
  await writeScores(page, ['Uno', 'Dos', 'Tres']);
  await page.evaluate(() => {
    localStorage.setItem('scoreEditor.v2', JSON.stringify({ title: 'Vieja', rows: [[]] }));
    localStorage.setItem('partitura.settings.v1', JSON.stringify({ keep: 1 }));
  });
  expect((await localTabs(page)).scores).toHaveLength(3);

  await signIn(page, freshEmail());
  expect(await page.evaluate(() => window.ScoreStore.remote)).toBe(true);
  expect(await tabTitles(page)).toEqual(['Uno', 'Dos', 'Tres']);
  expect(await cloudTitles(page)).toEqual(['Uno', 'Dos', 'Tres']);
  expect(await localTabs(page)).toBeNull();
  expect(await page.evaluate(() => [localStorage.getItem('scoreEditor.v2'), localStorage.getItem('scoreEditor.tabs.v1'), localStorage.getItem('partitura.settings.v1')]))
    .toEqual([null, null, JSON.stringify({ keep: 1 })]);
  await expect(page.locator('#accountToggle')).toBeVisible();
  await expect(page.locator('#accountSignIn')).toBeHidden();

  // Edits go to the cloud.
  await page.locator('#scoreTitle').fill('Tres editada');
  await expect.poll(() => cloudTitles(page)).toEqual(['Uno', 'Dos', 'Tres editada']);
  await expect(page.locator('#saveStatus')).toHaveText('Guardado');
  expect(errors).toEqual([]);
});

test('a failed upload keeps the local scores; the next load retries and then deletes them', async ({ page }) => {
  await open(page, '/es/');
  await writeScores(page, ['A', 'B']);
  await page.route('**/api/migrate', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"internal"}' }));
  await signIn(page, freshEmail());
  expect((await localTabs(page)).scores.map((one) => one.title)).toEqual(['A', 'B']);

  await page.unroute('**/api/migrate');
  await open(page, '/es/');
  expect(await localTabs(page)).toBeNull();
  const titles = await cloudTitles(page);
  expect(titles).toEqual(expect.arrayContaining(['A', 'B']));
});

test('a score too large for the cloud stays in this browser with a notice; the rest migrates', async ({ page }) => {
  await open(page, '/es/');
  await writeScores(page, ['Chica']);
  // A second score over the 1 MiB limit, written straight into the anonymous store.
  await page.evaluate(() => new Promise((resolve) => {
    const req = indexedDB.open('partitura', 1);
    req.onsuccess = () => {
      const tx = req.result.transaction('workspace', 'readwrite');
      const store = tx.objectStore('workspace');
      const get = store.get('tabs');
      get.onsuccess = () => {
        const tabs = get.result;
        tabs.scores.push({ ...tabs.scores[0], uid: 'grande01', title: 'Grande', pad: 'x'.repeat(1100 * 1024) });
        store.put(tabs, 'tabs');
      };
      tx.oncomplete = () => { req.result.close(); resolve(); };
    };
  }));
  await signIn(page, freshEmail());
  await expect(page.locator('#saveHeld')).toContainText('«Grande» es demasiado grande para guardarla en tu cuenta.');
  expect(await tabTitles(page)).toEqual(['Chica', 'Grande']);
  expect(await cloudTitles(page)).toEqual(['Chica']);
  expect(await localTabs(page)).toBeNull();
  expect(await page.evaluate(() => window.ScoreStore.pending())).toBeGreaterThan(0); // sign-out asks first
});

test('sign-out goes back to the local store; signing in again shows the cloud without importing or deleting local', async ({ page }) => {
  const email = freshEmail();
  await open(page, '/es/');
  await writeScores(page, ['Nube 1', 'Nube 2']);
  await signIn(page, email);
  expect(await tabTitles(page)).toEqual(['Nube 1', 'Nube 2']);

  await signOut(page);
  expect(await page.evaluate(() => Boolean(window.ScoreStore.remote))).toBe(false);
  expect(await page.evaluate(() => document.cookie)).not.toMatch(/(^|;\s*)pa=1/);
  expect(await tabTitles(page)).toHaveLength(1); // a blank score: the local copy went to the account
  await expect(page.locator('#accountSignIn')).toBeVisible();
  await page.locator('#scoreTitle').fill('Solo local');
  await page.waitForTimeout(800);

  await signIn(page, email);
  expect(await tabTitles(page)).toEqual(['Nube 1', 'Nube 2']);
  expect(await cloudTitles(page)).toEqual(['Nube 1', 'Nube 2']);
  expect((await localTabs(page)).scores.map((one) => one.title)).toEqual(['Solo local']);
});

test('offline, changes wait in the outbox and go up when the connection is back', async ({ page, context }) => {
  await open(page, '/es/');
  await writeScores(page, ['Antes']);
  await signIn(page, freshEmail());
  await context.setOffline(true);
  await page.locator('#scoreTitle').fill('Sin red');
  await expect(page.locator('#saveStatus')).toHaveText('Sin conexión: se guardará al reconectar');
  const queued = await page.evaluate(() => window.ScoreStore.pending());
  expect(queued).toBeGreaterThan(0);

  await context.setOffline(false);
  await expect.poll(() => cloudTitles(page), { timeout: 30_000 }).toEqual(['Sin red']);
  await expect(page.locator('#saveStatus')).toHaveText('Guardado');
  expect(await page.evaluate(() => window.ScoreStore.pending())).toBe(0);
});

test('anonymous visitors without the session cookie never call the API', async ({ page }) => {
  const api = [];
  page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) api.push(request.url()); });
  await open(page, '/es/');
  await expect(page.locator('#accountSignIn')).toBeVisible(); // everyone can sign up
  await page.locator('#scoreTitle').fill('Anónima');
  await open(page, '/es/');
  await expect(page.locator('#accountSignIn')).toBeVisible();
  await page.locator('#accountSignIn').click();
  await expect(page.locator('#accountDialog')).toBeVisible();
  await page.waitForTimeout(800);
  expect(api).toEqual([]);
});
