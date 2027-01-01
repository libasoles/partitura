// Tablets (900–1199px, or a wider touch screen): the palette and the tabs stay clear of the account and the menu, and the
// sheet is engraved wider and scaled down so four measures with lyrics fit. Phones and desktop keep their drawing.
import { test, expect } from '@playwright/test';
import { createScoreModel } from '../src/client/score-model.js';

const DEMO = '/es/demos/canto-en-la-rama/';
const ready = (page) => page.locator('#scoreStage[aria-busy="false"] svg g.measure, #scoreStage:not([aria-busy]) svg g.measure').first().waitFor();
const json = (body) => ({ contentType: 'application/json', body: JSON.stringify(body) });

// Right edge of the palette and the tabs against the left edge of the header's buttons.
const header = (page) => page.evaluate(() => {
  const boxes = (selector) => [...document.querySelectorAll(selector)].map((e) => e.getBoundingClientRect()).filter((r) => r.width);
  const palette = boxes('#scorePalette .score-palette-item');
  return {
    oneRow: Math.max(...palette.map((r) => r.top)) < Math.min(...palette.map((r) => r.bottom)),
    palette: Math.max(...palette.map((r) => r.right)),
    tabs: Math.max(...boxes('#scoreTabs > :not(.score-tab-break)').map((r) => r.right)),
    tools: Math.min(...boxes('#scoreShare, #account, #siteMenu').map((r) => r.left)),
  };
});

const lyricOverlaps = (page) => page.evaluate(() => {
  const boxes = [...document.querySelectorAll('#scoreStage g.verse')].map((e) => e.getBoundingClientRect());
  return boxes.filter((a, i) => boxes.slice(i + 1).some((b) => Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1
    && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3)).length;
});

for (const [width, height] of [[900, 1200], [1032, 1376], [1180, 820], [1366, 1024]]) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height }, hasTouch: true });

    test('the demo fits: nothing over the header buttons, no syllable over another', async ({ page }) => {
      await page.goto(DEMO);
      await ready(page);
      await expect(page.locator('#accountSignIn')).toBeVisible();
      await expect(page.locator('#scorePalette .score-palette-item').first()).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      await expect.poll(() => lyricOverlaps(page)).toBe(0);
      const at = await header(page);
      expect(at.oneRow).toBe(true);
      expect(at.palette).toBeLessThanOrEqual(at.tools);
      await expect(page.getByRole('button', { name: 'Iniciar sesión' })).toBeVisible();
    });

    test('signed in with many tabs, the share button is clear too', async ({ page, context, baseURL }) => {
      const M = createScoreModel({ grandStaff: true, choir: true });
      const scores = Array.from({ length: 12 }, (_, i) => ({ ...M.emptyScore(), title: `Partitura número ${i}`, uid: `uid0${i}`, updated: 1 }));
      await context.addCookies([{ name: 'pa', value: '1', url: baseURL }]);
      await page.route('**/api/**', (route) => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/api/me') return route.fulfill(json({ user: { id: 'u1', email: 'ana@example.com' }, migrated: true }));
        if (path === '/api/workspace') return route.fulfill(json({ active: 0, scores, folders: [] }));
        return route.fulfill(json({}));
      });
      await page.goto('/es/');
      await ready(page);
      await expect(page.locator('#scoreShare')).toBeVisible();
      await expect(page.locator('#accountToggle')).toBeVisible();
      await expect.poll(async () => { const at = await header(page); return at.tabs <= at.tools && at.palette <= at.tools && at.oneRow; }).toBe(true);
    });
  });
}

test('desktop keeps the full-size drawing and the sign-in text', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto(DEMO);
  await ready(page);
  await expect.poll(() => page.evaluate(() => document.getElementById('scoreStage').style.getPropertyValue('--score-scale'))).toBe('1');
  expect((await page.locator('#accountSignIn span').boundingBox()).width).toBeGreaterThan(50);
});
