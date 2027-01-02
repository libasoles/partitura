import { test, expect } from '@playwright/test';

// En un compás poco denso cada figura se dibuja en x proporcional a su `at`: agregar otra nota no mueve las que ya estaban.
async function open(page) {
  await page.goto('/es/');
  // El pentagrama del servidor ya se ve antes de que arranque el editor.
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  await expect(page.locator('#scoreStage g.measure').first()).toBeVisible();
  await page.evaluate(() => localStorage.clear());
}

const center = (page, id) => page.locator(`[id="${id}"] .notehead`).boundingBox().then((b) => b.x + b.width / 2);

test('agregar una segunda nota a la derecha no mueve la primera', async ({ page }) => {
  await open(page);
  const staff = await page.locator('#scoreStage g.measure').first().locator(':scope > g.staff > path').nth(2).boundingBox();
  await page.locator('#scoreStage').focus();
  await page.keyboard.press('4');
  await page.mouse.click(staff.x + staff.width * 0.5, staff.y);
  await expect(page.locator('#scoreStage g.note')).toHaveCount(1);
  const before = await center(page, 'e0-0');
  expect(Math.abs(before - (staff.x + staff.width * 0.5))).toBeLessThan(staff.width / 16);
  await page.mouse.click(staff.x + staff.width * 0.8, staff.y);
  await expect(page.locator('#scoreStage g.note')).toHaveCount(2);
  const after = await center(page, 'e0-0');
  expect(Math.abs(after - before)).toBeLessThan(2);
});

test('una tercera nota entre las dos tampoco mueve las anteriores', async ({ page }) => {
  await open(page);
  const staff = await page.locator('#scoreStage g.measure').first().locator(':scope > g.staff > path').nth(2).boundingBox();
  await page.locator('#scoreStage').focus();
  await page.keyboard.press('4');
  await page.mouse.click(staff.x + staff.width * 0.3, staff.y);
  await page.mouse.click(staff.x + staff.width * 0.8, staff.y);
  await expect(page.locator('#scoreStage g.note')).toHaveCount(2);
  const [a, b] = [await center(page, 'e0-0'), await center(page, 'e0-1')];
  await page.mouse.click(staff.x + staff.width * 0.55, staff.y);
  await expect(page.locator('#scoreStage g.note')).toHaveCount(3);
  const xs = await page.evaluate(() => [...document.querySelectorAll('#scoreStage g.note .notehead')].map((n) => { const r = n.getBoundingClientRect(); return (r.left + r.right) / 2; }));
  expect(xs.some((x) => Math.abs(x - a) < 2)).toBe(true);
  expect(xs.some((x) => Math.abs(x - b) < 2)).toBe(true);
});
