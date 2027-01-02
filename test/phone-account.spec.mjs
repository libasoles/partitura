// A signed-in phone (phone-account.js) and the sign-in-only button of the signed-out one. The API is mocked, so it runs
// under `astro preview`; the Worker side of "sign-in only" is in worker-auth.test.mjs.
import { test, expect, devices } from '@playwright/test';
import { createScoreModel } from '../src/client/score-model.js';

const M = createScoreModel({ grandStaff: true, choir: true });
const score = (uid, title, folder) => {
  const one = M.emptyScore();
  one.rows[0][0].push({ d: 'q', n: 30, at: 0 });
  one.rows[2][3].push({ d: 'q', n: 30, at: 0 }); // far away, so that play has something left from any measure
  return { ...one, uid, title, updated: 1, ...(folder ? { folder } : {}) };
};
const { viewport, userAgent, isMobile, hasTouch } = devices['Pixel 7'];
test.use({ viewport, userAgent, isMobile, hasTouch });

async function api(page, writes) {
  const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() !== 'GET') writes.push(`${request.method()} ${path} ${request.postData()}`);
    if (path === '/api/me') return route.fulfill(json({ user: { id: 'u1', email: 'ana@example.com' }, migrated: true }));
    if (path === '/api/workspace') return route.fulfill(json({ active: 0, scores: [score('uno01', 'Primera'), score('dos02', 'Segunda', 'fold1')], folders: [{ id: 'fold1', name: 'Coro' }] }));
    return route.fulfill(json({ status: true }));
  });
}

test('a score that is not there shows the list; an expired session, the signed-out page', async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: 'pa', value: '1', url: baseURL }]);
  await api(page, []);
  await page.goto('/es/?score=nohay');
  await expect(page.locator('.mobile-library li')).toHaveCount(2);
  await expect(page.locator('.mobile-library li').first()).toBeVisible();
  await page.route('**/api/me', (route) => route.fulfill({ status: 401, contentType: 'application/json', body: '{}' }));
  await page.goto('/es/');
  await expect(page.locator('#mobileSignIn')).toBeVisible();
  await expect(page.locator('.mobile-library')).toBeHidden();
});

test('signed in: the list of scores, one of them to play, nothing written', async ({ page, context, baseURL }) => {
  const writes = [];
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await context.addCookies([{ name: 'pa', value: '1', url: baseURL }]);
  await api(page, writes);
  await page.goto('/es/');
  await expect(page.locator('.mobile-library')).toContainText('Coro');
  await expect(page.locator('.mobile-library li')).toHaveCount(2);
  await expect(page.locator('.mobile-gate')).toBeHidden();
  await expect(page.locator('.score-editor')).toBeHidden();
  await expect(page.locator('#accountToggle')).toBeVisible();

  await page.getByRole('link', { name: 'Primera' }).click();
  await expect(page).toHaveURL(/score=uno01/);
  await page.locator('#scoreStage:not([aria-busy]) g.note').first().waitFor();
  await expect(page.locator('#scoreTitle')).toHaveValue('Primera');
  await expect(page.locator('.score-toolbar')).toBeHidden();
  expect(await page.locator('#scoreStage').evaluate((node) => node.inert)).toBe(true);
  await page.locator('#mobilePlay').click();
  await expect(page.locator('#mobilePlay')).toHaveAttribute('aria-pressed', 'true');

  // Turned sideways it is still the phone page.
  await page.setViewportSize({ width: 915, height: 412 });
  await expect(page.locator('.score-toolbar')).toBeHidden();
  await expect(page.locator('#mobilePlay')).toBeVisible();

  await page.locator('.mobile-library__back').click();
  await expect(page.locator('.mobile-library li')).toHaveCount(2);
  expect(writes).toEqual([]);
  expect(errors).toEqual([]);
});

test('a subfolder is listed after the folder that holds it, with its path', async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: 'pa', value: '1', url: baseURL }]);
  await api(page, []);
  await page.route('**/api/workspace', (route) => route.fulfill({ json: {
    active: 0,
    scores: [score('uno01', 'Primera', 'fold2'), score('dos02', 'Segunda', 'fold1'), score('tres03', 'Tercera')],
    folders: [{ id: 'fold2', name: 'Bach', parent: 'fold1' }, { id: 'fold3', name: 'Solos' }, { id: 'fold1', name: 'Coro' }],
  } }));
  await page.goto('/es/');
  await expect(page.locator('.mobile-library h3')).toHaveText(['Coro', 'Coro › Bach']);
  await expect(page.locator('.mobile-library li')).toHaveText(['Segunda', 'Primera', 'Tercera']);
});

test('a tap on a measure moves the play bar: stopped, playing and paused', async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: 'pa', value: '1', url: baseURL }]);
  const writes = [];
  await api(page, writes);
  await page.goto('/es/?score=uno01');
  await page.locator('#scoreStage:not([aria-busy]) g.note').first().waitFor();
  const tap = async (selector) => {
    const box = await page.locator(selector).first().boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  };
  const hint = page.locator('.score-playback-hint');
  const cursor = page.locator('.score-playback-cursor');
  const play = page.locator('#mobilePlay');

  await tap('#m2 .staff');
  await expect(hint).toHaveAttribute('data-measure', '2');
  await tap('#e0-0 .notehead');
  await expect(hint).toHaveAttribute('data-measure', '0');
  await tap('#m1 .staff');
  await expect(hint).toHaveAttribute('data-measure', '1');

  await play.click();
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  await expect(cursor).toHaveAttribute('data-measure', '1');
  await expect(hint).toHaveCount(0);

  await tap('#m5 .staff');
  await expect(cursor).toHaveAttribute('data-measure', '5', { timeout: 1000 });
  await expect(play).toHaveAttribute('aria-pressed', 'true');

  await play.click();
  await expect(play).toHaveAttribute('aria-pressed', 'false');
  await tap('#m3 .staff');
  await expect(hint).toHaveAttribute('data-measure', '3');
  await expect(cursor).toBeHidden();
  await play.click();
  await expect(cursor).toHaveAttribute('data-measure', '3');
  await expect(cursor).toBeVisible();
  await expect(page.locator('.is-selected')).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('a phone demo, once started: a tap moves the play bar and never edits', async ({ page }) => {
  await page.goto('/es/demos/canto-en-la-rama/');
  await page.locator('#mobilePlay').click();
  const cursor = page.locator('.score-playback-cursor');
  await expect(cursor).toBeVisible();
  const notes = await page.locator('#scoreStage g.note').count();
  await page.locator('#m4').evaluate((node) => node.scrollIntoView({ block: 'center', behavior: 'instant' }));
  const box = await page.locator('#m4 .staff').first().boundingBox();
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect(cursor).toHaveAttribute('data-measure', '4', { timeout: 1000 });
  expect(await page.locator('#scoreStage g.note').count()).toBe(notes);
});

test('opening a score shows the spinner from the first paint, never the empty staff', async ({ page, context, baseURL }) => {
  await context.addCookies([{ name: 'pa', value: '1', url: baseURL }]);
  await api(page, []);
  // No script file arrives yet: only the HTML, its inline scripts and the styles.
  let release;
  const held = new Promise((resolve) => { release = resolve; });
  await page.route('**/*.js', async (route) => { await held; await route.continue(); });
  await page.goto('/es/?score=uno01', { waitUntil: 'commit' });
  const stage = page.locator('#scoreStage');
  await expect(stage).toBeVisible();
  await expect(stage.locator('> svg').first()).toBeHidden();
  await expect(page.locator('#scoreTitle')).toBeHidden();
  await expect(page.locator('#mobilePlay')).toBeHidden();
  expect(await stage.evaluate((node) => getComputedStyle(node, '::after').animationName)).toBe('score-spin');
  const back = page.locator('.mobile-library__back');
  await expect(back).toBeInViewport({ ratio: 1 });
  const top = (await back.boundingBox()).y;
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/loading.png` });
  release();
  await expect(page.locator('#accountToggle')).toBeVisible();
  expect((await back.boundingBox()).y).toBe(top); // the avatar does not push the page down
  await page.locator('#scoreStage:not([aria-busy]) g.note').first().waitFor();
  await expect(page.locator('#scoreTitle')).toBeVisible();
  await expect(page.locator('#mobilePlay')).toBeVisible();
  await expect(page.locator('#scoreTitle')).toHaveValue('Primera');
  expect(await stage.evaluate((node) => getComputedStyle(node, '::after').content)).toBe('none');
});

test('links to the editor name the list of scores on a phone, and the editor on a wide screen', async ({ page }) => {
  const link = page.locator('.editor-link');
  const source = () => link.locator('img').evaluate((node) => new URL(node.currentSrc).pathname);
  await page.goto('/es/tutoriales/');
  await expect(link).toHaveText(/Índice de partituras/, { useInnerText: true });
  await expect.poll(source).toBe('/pluma-escribiendo.svg');
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/tutorials.png` });
    await link.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.SHOT}/tutorials-foot.png` });
    await page.goto('/es/tutoriales/voices/');
    await page.locator('.docs-nav summary').click();
    await page.screenshot({ path: `${process.env.SHOT}/tutorial-open.png` });
  }
  await page.goto('/es/terminos/');
  await page.locator('#siteMenuToggle').click();
  await expect(page.getByRole('menuitem', { name: 'Índice de partituras' })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Abrir el editor' })).toHaveCount(0);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/menu.png` });
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(page.getByRole('menuitem', { name: 'Abrir el editor' })).toBeVisible();
});

test('signed out: the button signs in only', async ({ page }) => {
  const writes = [];
  await api(page, writes);
  await page.goto('/es/');
  await expect(page.locator('.mobile-library')).toBeHidden();
  await page.locator('#mobileSignIn').click();
  await expect(page.locator('#accountDialog')).toContainText('Las cuentas se crean desde una computadora');
  await page.locator('#accountEmailInput').fill('ana@example.com');
  await page.locator('#accountSend').click();
  await expect(page.locator('#accountDialog')).toContainText('Si ana@example.com tiene una cuenta');
  expect(writes).toHaveLength(1);
  expect(writes[0]).toContain('"loginOnly":true');
});

test('the installation is offered only with a session', async ({ page, context, baseURL }) => {
  await api(page, []);
  await page.goto('/es/');
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
  await context.addCookies([{ name: 'pa', value: '1', url: baseURL }]);
  await page.goto('/es/');
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', '/app-es.webmanifest');
  const manifest = await (await page.request.get('/app-es.webmanifest')).json();
  expect(manifest).toMatchObject({ start_url: '/es/', display: 'standalone' });
  for (const icon of manifest.icons) expect((await page.request.get(icon.src)).status()).toBe(200);
  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt', { cancelable: true });
    event.prompt = async () => { window.prompted = true; };
    window.dispatchEvent(event);
  });
  await page.getByRole('button', { name: 'Instalar app' }).click();
  expect(await page.evaluate(() => window.prompted)).toBe(true);
});

test('on an iPhone the button explains how to install', async ({ page, context, baseURL }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: false }));
  await page.addInitScript(() => Object.defineProperty(navigator, 'maxTouchPoints', { value: 5 }));
  await context.addCookies([{ name: 'pa', value: '1', url: baseURL }]);
  await api(page, []);
  await page.goto('/es/');
  await page.getByRole('button', { name: 'Instalar app' }).click();
  await expect(page.locator('#mobileInstallHelp')).toContainText('Agregar a inicio');
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/ios.png` });
});

test('the installed app: logo and sign-in when signed out, the list without the install button when signed in', async ({ page, context, baseURL }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  await api(page, []);
  await page.goto('/es/');
  await expect(page.locator('.mobile-gate__logo')).toBeVisible();
  await expect(page.locator('#mobileSignIn')).toBeVisible();
  for (const hidden of ['#mobileGateTitle', '.mobile-gate__intro', '.mobile-gate__features', '.site-footer']) await expect(page.locator(hidden)).toBeHidden();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/app.png` });
  await page.locator('#mobileSignIn').click();
  await expect(page.locator('#accountDialog')).toBeVisible();
  await context.addCookies([{ name: 'pa', value: '1', url: baseURL }]);
  await page.goto('/es/');
  await expect(page.locator('.mobile-library li')).toHaveCount(2);
  await expect(page.locator('.mobile-library__install')).toBeHidden();
});

test('what goes over the staff in HTML shrinks with it: registers, measure numbers, barre', async ({ page, context, baseURL }) => {
  const choir = score('coro1', 'Coro');
  Object.assign(choir, { instrument: 'voices', parts: 2, tempo: 120, tools: { intervals: true, voices: true } });
  choir.rows[0][1] = [0, 1, 2, 3, 4].map((k) => ({ d: 'q', n: 30, at: k * 24 })); // one beat too many
  const guitar = score('guita', 'Guitarra');
  Object.assign(guitar, { instrument: 'guitar', showTabs: true, author: 'Ana' });
  guitar.rows.forEach((row) => row.forEach((measure, mi) => { measure.length = 0; for (let k = 0; k < 8; k += 1) measure.push({ d: 'e', n: 28 + ((k + mi) % 6), at: k * 12 }); }));
  M.setBarre(guitar, 0, 0, 5);
  await context.addCookies([{ name: 'pa', value: '1', url: baseURL }]);
  await api(page, []);
  await page.route('**/api/workspace', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ active: 0, scores: [choir, guitar], folders: [] }) }));
  const space = () => page.locator('#scoreStage g.staff').first().evaluate((staff) => {
    const lines = staff.querySelectorAll(':scope > path');
    return lines[1].getBoundingClientRect().top - lines[0].getBoundingClientRect().top;
  });
  const fontSize = (selector) => page.locator(selector).first().evaluate((node) => parseFloat(getComputedStyle(node).fontSize));

  await page.goto('/es/?score=coro1');
  await page.locator('#scoreStage:not([aria-busy]) .score-register-trigger').first().waitFor();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/registers.png` });
  await expect(page.locator('.score-author')).toBeHidden(); // empty: no placeholder in read mode
  // The overfull measure is detected, but its warning is for whoever edits.
  await expect(page.locator('.score-problems-dot:not([hidden])')).toHaveCount(1);
  await expect(page.locator('.score-problems-dot')).toBeHidden();
  expect(await fontSize('.score-register-trigger')).toBeLessThan(2.5 * await space());
  expect(await fontSize('.score-measure-number')).toBeLessThan(2 * await space());

  await page.goto('/es/?score=guita');
  await page.locator('#scoreStage:not([aria-busy]) .ascii-tabs-fret').first().waitFor();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/guitar.png` });
  await expect(page.locator('.score-author')).toBeVisible();
  expect(await fontSize('.score-barre-field')).toBeLessThan(2.5 * await space());
});

test('guitar tablature fits between the rows, at the size of the staff', async ({ page, context, baseURL }) => {
  const one = M.emptyScore();
  const names = ['Dm', 'C', 'F', 'Gm7'];
  Object.assign(one, { uid: 'tab01', title: 'Mi dicha lejana', updated: 1, instrument: 'guitar', clef: 'guitar', showTabs: true, chords: {} });
  one.rows = [0, 1, 2, 3].map((row) => [0, 1, 2, 3].map((k) => {
    one.chords[row * 4 + k] = [{ at: 0, name: names[k] }];
    return [30, 29, 27, 25, 23, 24, 25, 27].map((n, i) => ({ d: 'e', n: n + (k % 2), at: i * 12 }));
  }));
  await context.addCookies([{ name: 'pa', value: '1', url: baseURL }]);
  await api(page, []);
  await page.route('**/api/workspace', (route) => route.fulfill({ json: { active: 0, scores: [one], folders: [] } }));
  await page.goto('/es/?score=tab01');
  await expect(page.locator('.score-tab .ascii-tabs-cell').first()).toBeVisible();
  await expect(page.locator('.score-tab-clef')).toHaveCount(12);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/tabs.png`, fullPage: true });
  const rows = await page.evaluate(() => {
    const box = (node) => node.getBoundingClientRect();
    const tabs = [...document.querySelectorAll('.score-tab')];
    return [...document.querySelectorAll('#scoreStage g.system')].map((system, row) => {
      const strings = [...tabs[row].querySelectorAll('.ascii-tabs-cell')].map(box);
      const notes = [...system.querySelectorAll('g.note g.notehead')].map((n) => box(n).left + box(n).width / 2);
      const frets = [...tabs[row].querySelectorAll('.ascii-tabs-cell')].filter((n) => /\d/.test(n.textContent)).map((n) => box(n).left + box(n).width / 2);
      return {
        staffBottom: Math.max(...[...system.querySelectorAll('g.staff > path')].map((n) => box(n).bottom)),
        top: Math.min(...[...system.querySelectorAll('g.staff > path, g.dir, g.note')].map((n) => box(n).top)),
        tabTop: Math.min(...strings.map((r) => r.top)), tabBottom: Math.max(...strings.map((r) => r.bottom)),
        apart: Math.max(...notes.map((x) => Math.min(...frets.map((f) => Math.abs(f - x))))),
        scrolls: tabs[row].scrollHeight > tabs[row].clientHeight + 1,
      };
    });
  });
  expect(rows).toHaveLength(4);
  rows.forEach((row, i) => {
    expect(row.tabTop).toBeGreaterThan(row.staffBottom);
    expect(row.apart).toBeLessThan(4);
    if (rows[i + 1]) expect(row.tabBottom).toBeLessThan(rows[i + 1].top);
  });
});
