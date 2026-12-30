import { test, expect } from '@playwright/test';

// Pro se activa con ?pro; un enlace viejo con #pro pasa al query y sigue activándolo.
test('an old #pro link moves to ?pro and still enables Pro', async ({ page }) => {
  await page.goto('/es/#pro');
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  const url = new URL(page.url());
  expect(url.hash).toBe('');
  expect(url.searchParams.has('pro')).toBe(true);
  expect(url.search).toMatch(/[?&]pro(&|$)/); // sin `pro=`
  await expect(page.locator('.score-doc-tab-close')).toHaveCount(1); // pestañas cerrables: Pro
});

test('without ?pro there is no Pro', async ({ page }) => {
  await page.goto('/es/');
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  await expect(page.locator('.score-doc-tab-close')).toHaveCount(0);
});
