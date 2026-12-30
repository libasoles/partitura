// Despliegue en Cloudflare Workers con el CLI `cf` (sin config de Wrangler). Los assets salen de dist/ (Astro,
// salida estática); el directorio se declara en wrangler.config.ts porque cloudflare.config.ts no lo admite.
import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'partitura',
    entrypoint,
    compatibilityDate: '2026-12-29',
    assets: {
      // Astro usa trailingSlash: 'always' y build.format 'directory' (/es/ -> es/index.html).
      htmlHandling: 'force-trailing-slash',
      notFoundHandling: '404-page',
      // Solo la API pasa por el Worker; los archivos estáticos se sirven directo.
      runWorkerFirst: ['/api/*'],
    },
    env: {
      ASSETS: bindings.assets(),
    },
  },
});
