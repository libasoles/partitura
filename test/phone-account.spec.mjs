// A signed-in phone (phone-account.js) and the sign-in-only button of the signed-out one. The API is mocked, so it runs
// under `astro preview`; the Worker side of "sign-in only" is in worker-auth.test.mjs.
import { test, expect, devices } from '@playwright/test';
import { createScoreModel } from '../src/client/score-model.js';

const M = createScoreModel({ grandStaff: true, choir: true });
const score = (uid, title, folder) => {
  const one = M.emptyScore();
  one.rows[0][0].push({ d: 'q', n: 30, at: 0 });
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

test('what goes over the staff in HTML shrinks with it: registers, measure numbers, tablature', async ({ page, context, baseURL }) => {
  const choir = score('coro1', 'Coro');
  Object.assign(choir, { instrument: 'voices', parts: 2, tempo: 120, tools: { intervals: true, voices: true } });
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
  expect(await fontSize('.score-register-trigger')).toBeLessThan(2.5 * await space());
  expect(await fontSize('.score-measure-number')).toBeLessThan(2 * await space());

  await page.goto('/es/?score=guita');
  await page.locator('#scoreStage:not([aria-busy]) .ascii-tabs-fret').first().waitFor();
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/tabs.png` });
  await expect(page.locator('.score-author')).toBeVisible();
  expect(await fontSize('.score-tab .ascii-tabs-fret')).toBeLessThan(2.5 * await space());
});
