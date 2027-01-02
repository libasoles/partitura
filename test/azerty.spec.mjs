import { test, expect } from '@playwright/test';

// Las teclas de un teclado AZERTY: lo que escriben (`key`) y su lugar físico (`code`).
const press = (page, key, code) => page.evaluate(([k, c]) => {
  document.getElementById('scoreStage').dispatchEvent(new KeyboardEvent('keydown', { key: k, code: c, bubbles: true, cancelable: true }));
}, [key, code]);

const tool = (page, shortcut) => page.locator(`.score-palette [data-shortcut="${shortcut}"]`);

test('en un teclado AZERTY los números y las letras eligen la figura que dice la paleta', async ({ page }) => {
  await page.goto('/fr/');
  await expect(page.locator('#scoreStage[aria-busy="true"]')).toHaveCount(0);
  await expect(tool(page, '4')).toHaveAttribute('aria-label', /Noire/);

  for (const [key, code, shortcut] of [
    ['&', 'Digit1', '1'], ["'", 'Digit4', '4'], ['(', 'Digit5', '5'],
    ['q', 'KeyA', 'q'], ['w', 'KeyZ', 'w'], ['s', 'KeyS', 's'],
  ]) {
    await press(page, key, code);
    await expect(tool(page, shortcut), `${key} (${code})`).toHaveAttribute('aria-pressed', 'true');
  }
  // La A suelta la herramienta aunque esté donde QWERTY tiene la Q; la Z (donde está la W) no elige nada.
  await press(page, 'a', 'KeyQ');
  await expect(page.locator('.score-palette [data-shortcut][aria-pressed="true"]')).toHaveCount(0);
  await press(page, 'z', 'KeyW');
  await expect(page.locator('.score-palette [data-shortcut][aria-pressed="true"]')).toHaveCount(0);
});
