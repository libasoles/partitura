# Desarrollo

Información para quien trabaja en el código (personas y agentes). El README público no la incluye.

## Stack

[Astro](https://astro.build) (salida estática) · [Verovio](https://www.verovio.org) (engraving, WebAssembly) · jsPDF (PDF) · React + Radix UI (toasts y diálogos).

Disponible en español, inglés y portugués, y renderizado en el servidor para que todo el contenido sea indexable. El detalle de la arquitectura está en `AGENTS.md`.

## Empezar

Requiere Node >= 22.12 (ver `.nvmrc`).

```sh
npm install
npm run dev
```

```sh
npm run build   # sitio estático en dist/; SITE_URL=https://ejemplo.com para el dominio de canonical, hreflang y sitemap
npm test        # después del build: verifica el HTML generado
npm run check   # astro check (tipos)
```

Las pruebas de navegador generan el sitio estático y lo verifican con Chromium de Playwright y un perfil aislado:

```sh
npx playwright install chromium   # una vez por equipo
npm run test:browser              # inicia su propio servidor de prueba
```

## Reutilizar el editor

El editor también se consume durante el build de guitar-chords, desde una revisión fija de este repositorio. Ver [la integración y actualización de la dependencia](shared-editor.md).

## Capturas del README

`docs/editor.png` y `docs/ajustes.png` se generan con Playwright a 1440×1100 (factor 2) sobre `/es/demos/canto-en-la-rama/?tools=voices,play,intervals&sound=uh&banner=hide`, con Repetición y Dinámica activadas en Ajustes, las voces 1–3 elegidas en la leyenda e Intervalos activado. La biblioteca de patrones queda apagada. La segunda captura tiene el panel de Ajustes abierto.

## Deploy

El sitio corre en **Cloudflare Workers**: el Worker `partitura` sirve `dist/` como static assets y reserva `/api/*` para la API (por ahora responde 404 JSON). El proyecto de Cloudflare vive en `worker/`, con su propio `package.json` (`cf` y `wrangler`):

- `worker/cloudflare.config.ts`: nombre, fecha de compatibilidad, binding `ASSETS`, manejo de HTML (`force-trailing-slash`, como `trailingSlash: 'always'` de Astro), `404-page` (`dist/404.html`) y `runWorkerFirst: ['/api/*']` (lo demás se sirve directo, con `public/_headers` y `public/_redirects`).
- `worker/wrangler.config.ts`: solo `assetsDirectory: '../dist'` (`cloudflare.config.ts` no admite el directorio de assets).
- `worker/index.ts`: el `fetch` del Worker.

Por qué un proyecto aparte: `cf` detecta Astro en el `package.json` de la raíz e intenta un build con el adaptador de Cloudflare (que no usamos: la salida es estática). En `worker/` no hay framework, así que `cf` delega en Wrangler.

```bash
npm ci --prefix worker            # una vez
npm run build                     # dist/
cd worker && npx cf dev -- --port 8788   # el Worker con dist/ en http://localhost:8788
cd worker && npx cf deploy        # deploy manual (requiere `npx cf auth login`)
```

`public/.assetsignore` deja afuera los `.br`/`.gz` de `scripts/compress.mjs` (Cloudflare comprime en el borde; siguen sirviendo para `npm run serve`). El `.wasm` de Verovio (~7 MB) está bajo el límite de 25 MiB por archivo.

En cada push a `main`, GitHub Actions (`.github/workflows/deploy.yml`) hace `npm ci`, build y `npm test`, y después `npx cf deploy` desde `worker/`. Secrets del repo: `CLOUDFLARE_API_TOKEN` (Workers Scripts Edit, Workers Routes Edit, D1 Edit) y `CLOUDFLARE_ACCOUNT_ID`. URL de respaldo: https://partitura.juanacabrera.workers.dev.

Para un secret suelto (cf todavía no lo soporta): `npx wrangler secret put <NOMBRE> --name partitura` (desde `worker/`), o `cf deploy --secrets-file <archivo>`.
