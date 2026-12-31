import { test, expect } from '@playwright/test';
import { asPro } from './pro.mjs';

async function open(page, url) {
  await page.goto(url);
  await page.locator('#scoreStage:not([aria-busy]) g.measure').first().waitFor();
  await page.waitForFunction(() => window.scoreEditor && document.querySelector('#scoreSettingsToggle'));
}

async function enable(page) {
  await page.locator('#scoreSettingsToggle').click();
  await page.locator('.score-settings-category[data-category="staffEdit"] input').check();
  await page.keyboard.press('Escape');
  await page.mouse.click(5, 5);
}

test('sin sesion no hay edicion de pentagrama', async ({ page }) => {
  await open(page, '/es/');
  await expect(page.locator('.score-staff-edit')).toHaveCount(0);
  await page.locator('#scoreSettingsToggle').click();
  await expect(page.locator('.score-settings-category[data-category="staffEdit"]')).toHaveCount(0);
});

test('Pro: herramientas de renglon, duplicar, reordenar y borrar con confirmacion', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await asPro(page);
  await open(page, '/es/');
  await expect(page.locator('.score-staff-edit')).toHaveCount(0);
  await enable(page);
  const tools = page.locator('.score-staff-edit');
  const rows = await tools.count();
  expect(rows).toBeGreaterThanOrEqual(2);

  // Apiladas en vertical, una sobre otra, con tooltip.
  const boxes = await tools.first().locator('button').evaluateAll((els) => els.map((el) => el.getBoundingClientRect()));
  expect(boxes).toHaveLength(3);
  expect(boxes[1].top).toBeGreaterThan(boxes[0].top);
  expect(boxes[2].top).toBeGreaterThan(boxes[1].top);
  expect(Math.abs(boxes[0].left - boxes[2].left)).toBeLessThan(1);
  expect(boxes[0].width).toBeLessThanOrEqual(24);
  await expect(tools.first().locator('[data-action=duplicate]')).toHaveAttribute('data-tooltip', 'Duplicar el renglón');

  // Duplicar agrega un renglon justo debajo.
  await tools.first().locator('[data-action=duplicate]').click();
  await expect(tools).toHaveCount(rows + 1);

  // Borrar pide confirmacion: cancelar no cambia nada, confirmar quita el renglon.
  await tools.nth(1).locator('[data-action=remove]').click();
  await page.locator('.confirm-cancel').click();
  await expect(tools).toHaveCount(rows + 1);
  await tools.nth(1).locator('[data-action=remove]').click();
  await page.locator('.confirm-danger').click();
  await expect(tools).toHaveCount(rows);

  // Reordenar arrastrando el asa del primer renglon hasta debajo del segundo.
  await page.evaluate(() => {
    window.scoreEditor.score.rows[0][0].push({ n: 64, d: 'q', at: 0 });
    window.scoreEditor.render();
  });
  await expect(page.locator('.confirm-content')).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.body).pointerEvents)).not.toBe('none');
  const grip = await tools.first().locator('[data-action=move]').boundingBox();
  const second = await tools.nth(1).boundingBox();
  const third = await tools.nth(2).boundingBox();
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(grip.x + 4, (second.y + third.y) / 2 + second.height / 2 + 10, { steps: 8 });
  await expect(page.locator('.score-row-drop')).toBeVisible();
  await expect(page.locator('.score-marquee')).toHaveCount(0);
  await page.mouse.up();
  await expect(page.locator('.score-row-drop')).toHaveCount(0);
  const marked = await page.evaluate(() => window.scoreEditor.score.rows.findIndex((row) => row[0].length > 0));
  expect(marked).toBe(1);
  expect(errors).toEqual([]);
});
