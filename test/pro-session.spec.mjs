import { test, expect } from '@playwright/test';
import { asPro } from './pro.mjs';

async function open(page, url) {
  await page.goto(url);
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
}

// Pro es tener sesión: la URL ya no lo activa.
test('a session enables Pro', async ({ page }) => {
  await asPro(page);
  await open(page, '/es/');
  await expect(page.locator('.score-doc-tab-close')).toHaveCount(1); // pestañas cerrables: Pro
  await expect(page.locator('#accountToggle')).toBeVisible();
  await expect(page.locator('#accountSignIn')).toBeHidden();
});

for (const mark of ['?pro', '#pro']) {
  test(`without a session, an old ${mark} link opens the free editor and loses the mark`, async ({ page }) => {
    const api = [];
    page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api/')) api.push(request.url()); });
    await open(page, `/es/${mark}`);
    const url = new URL(page.url());
    expect(url.hash).toBe('');
    expect(url.searchParams.has('pro')).toBe(false);
    await expect(page.locator('#accountSignIn')).toBeVisible(); // a todos en escritorio
    await expect(page.locator('.score-doc-tab-close')).toHaveCount(0);
    await page.locator('#accountSignIn').click();
    await expect(page.locator('#accountDialog')).toBeVisible();
    expect(api).toEqual([]);
  });
}

test('on a phone only its own sign-in button shows, also once a demo has started the editor', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/es/demos/canto-en-la-rama/');
  await page.locator('#mobilePlay').click();
  await page.waitForFunction(() => window.scoreEditor);
  await expect(page.locator('#account')).toBeHidden();
});
