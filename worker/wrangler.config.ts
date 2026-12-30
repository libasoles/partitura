// Ajustes de build que cf delega en Wrangler (cloudflare.config.ts no admite el directorio de assets).
// Los assets son la salida estática de Astro en la raíz del repo: correr `npm run build` antes.
import { defineWranglerConfig } from 'wrangler/experimental-config';

export default defineWranglerConfig({
  assetsDirectory: '../dist',
});
