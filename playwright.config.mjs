import { defineConfig } from '@playwright/test';

// PW_PORT: otro puerto, para correr varias suites a la vez. PW_NO_BUILD=1: usa el dist/ que ya existe.
const port = Number(process.env.PW_PORT) || 4455;
const origin = `http://127.0.0.1:${port}`;
// --ignore-lock: servidor en primer plano. Sin él, cuando lo ejecuta un agente, Astro lo manda a segundo plano, Playwright
// aborta («Process from config.webServer exited early») y el servidor queda huérfano ocupando el puerto.
const preview = `npm run preview -- --ignore-lock --host 127.0.0.1 --port ${port}`;

export default defineConfig({
  testDir: './test',
  testMatch: '**/*.spec.mjs',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 30_000 },
  use: {
    baseURL: origin,
    viewport: { width: 1440, height: 1000 },
    // Sin Analytics: es lo único externo de la página, `load` lo espera (una red lenta hacía vencer los tests) y contaría visitas.
    launchOptions: { args: ['--host-resolver-rules=MAP *.googletagmanager.com ~NOTFOUND, MAP *.google-analytics.com ~NOTFOUND'] },
  },
  webServer: {
    command: process.env.PW_NO_BUILD ? preview : `npm run build && ${preview}`,
    url: `${origin}/es/`,
    timeout: 120_000,
  },
});
