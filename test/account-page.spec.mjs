// The account page (AccountPage.astro, account-page.js). The API is mocked, so it runs under `astro preview`.
import { test, expect } from '@playwright/test';

const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

async function signedIn({ page, context, baseURL }, { deleteStatus = 200 } = {}) {
  const calls = [];
  await context.addCookies([{ name: 'pa', value: '1', url: baseURL }]);
  await page.route('**/api/**', (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    calls.push(`${request.method()} ${path}`);
    if (path === '/api/me') return route.fulfill(json({ user: { id: 'u1', email: 'ana@example.com', name: 'Ana' }, migrated: true }));
    if (path === '/api/stats') return route.fulfill(json({ scores: 12, recent: 3, folders: 2 }));
    if (path === '/api/workspace') return route.fulfill(json({ active: 0, scores: [], folders: [] }));
    if (path === '/api/account') return route.fulfill(json(deleteStatus === 200 ? { deleted: true } : { error: 'internal' }, deleteStatus));
    return route.fulfill(json({}));
  });
  return calls;
}

test('the account menu leads to the page, with the stats; deleting is not in the menu', async ({ page, context, baseURL }) => {
  await signedIn({ page, context, baseURL });
  await page.goto('/es/?pro');
  await page.locator('#accountToggle').click();
  const menu = page.locator('#accountMenu');
  await expect(menu.getByRole('menuitem')).toHaveText(['Cuenta', 'Cerrar sesión']);
  if (process.env.SHOT) await page.screenshot({ path: `${process.env.SHOT}/menu.png` });
  await menu.getByRole('menuitem', { name: 'Cuenta' }).click();
  await expect(page).toHaveURL(/\/es\/cuenta\/\?pro$/);
  await expect(page.locator('#accountPageEmail')).toHaveText('ana@example.com');
  await expect(page.locator('[data-stat="scores"]')).toHaveText('12');
  await expect(page.locator('[data-stat="recent"]')).toHaveText('3');
  await expect(page.locator('[data-stat="folders"]')).toHaveText('2');
  await expect(page.getByRole('link', { name: /Volver a mis partituras/ })).toHaveAttribute('href', '/es/?pro');
  if (process.env.SHOT) {
    await page.screenshot({ path: `${process.env.SHOT}/desktop.png` });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${process.env.SHOT}/phone.png` });
    await page.locator('#accountDelete').click();
    await page.screenshot({ path: `${process.env.SHOT}/dialog.png` });
  }
});

test('deleting asks first; cancelling does nothing, confirming deletes and goes back to the editor', async ({ page, context, baseURL }) => {
  const calls = await signedIn({ page, context, baseURL });
  await page.goto('/es/cuenta/');
  await page.evaluate(() => localStorage.setItem('partitura.account', 'u1'));
  await page.locator('#accountDelete').click();
  await expect(page.locator('#accountDeleteDialog')).toBeVisible();
  await page.locator('#accountDeleteCancel').click();
  await expect(page.locator('#accountDeleteDialog')).toBeHidden();
  expect(calls).not.toContain('DELETE /api/account');
  await page.locator('#accountDelete').click();
  await page.locator('#accountDeleteConfirm').click();
  await expect(page).toHaveURL(/\/es\/$/);
  expect(calls).toContain('DELETE /api/account');
  expect(await page.evaluate(() => [document.cookie.includes('pa=1'), localStorage.getItem('partitura.account')])).toEqual([false, null]);
});

test('a failed deletion says so and stays', async ({ page, context, baseURL }) => {
  await signedIn({ page, context, baseURL }, { deleteStatus: 500 });
  await page.goto('/en/account/');
  await page.locator('#accountDelete').click();
  await page.locator('#accountDeleteConfirm').click();
  await expect(page.locator('#accountDeleteError')).toBeVisible();
  await expect(page.locator('#accountDeleteConfirm')).toBeEnabled();
  await expect(page).toHaveURL(/\/en\/account\/$/);
});

test('signed out: the way to sign in, without calling the API', async ({ page }) => {
  const api = [];
  page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) api.push(request.url()); });
  await page.goto('/pt/conta/');
  await expect(page.locator('#accountPageOut')).toBeVisible();
  await expect(page.locator('#accountDelete')).toBeHidden();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  expect(api).toEqual([]);
});
