# Desarrollo

Información para quien trabaja en el código (personas y agentes). El README público no la incluye.

## Stack

[Astro](https://astro.build) (salida estática) · [Verovio](https://www.verovio.org) (engraving, WebAssembly) · jsPDF (PDF) · React + Radix UI (toasts y diálogos).

Disponible en español, inglés, portugués y francés, y renderizado en el servidor para que todo el contenido sea indexable. El detalle de la arquitectura está en `AGENTS.md`.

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

Usa el puerto 4455. `PW_PORT=4460` elige otro (para correr varias a la vez) y `PW_NO_BUILD=1` reutiliza el `dist/` ya generado. Un solo archivo: `npm run test:browser -- test/clef.spec.mjs`.

## Reutilizar el editor

El editor también se consume durante el build de guitar-chords, desde una revisión fija de este repositorio. Ver [la integración y actualización de la dependencia](shared-editor.md).

## Capturas del README

`docs/editor.png` y `docs/ajustes.png` se generan con Playwright a 1440×1100 (factor 2) sobre `/es/demos/canto-en-la-rama/?tools=voices,play,intervals&sound=uh&banner=hide`, con Repetición y Dinámica activadas en Ajustes, las voces 1–3 elegidas en la leyenda e Intervalos activado. La biblioteca de patrones queda apagada. La segunda captura tiene el panel de Ajustes abierto.

## Deploy

El sitio corre en **Cloudflare Workers**: el Worker `partitura` sirve `dist/` como static assets y atiende `/api/*` (cuentas con Better Auth y partituras en D1; ver `AGENTS.md`). El proyecto de Cloudflare vive en `worker/`, con su propio `package.json` (`cf` y `wrangler`):

- `worker/cloudflare.config.ts`: nombre, fecha de compatibilidad, binding `ASSETS`, manejo de HTML (`force-trailing-slash`, como `trailingSlash: 'always'` de Astro), `404-page` (`dist/404.html`) y `runWorkerFirst: ['/api/*']` (lo demás se sirve directo, con `public/_headers` y `public/_redirects`).
- `worker/wrangler.config.ts`: solo `assetsDirectory: '../dist'` (`cloudflare.config.ts` no admite el directorio de assets).
- `worker/index.ts`: el `fetch` del Worker (router de `/api/*`); `auth.ts`, `email.ts` y `scores.ts`, la API; `migrations/`, las tablas de D1.

Por qué un proyecto aparte: `cf` detecta Astro en el `package.json` de la raíz e intenta un build con el adaptador de Cloudflare (que no usamos: la salida es estática). En `worker/` no hay framework, así que `cf` delega en Wrangler.

```bash
npm ci --prefix worker            # una vez
npm run build                     # dist/
cd worker && npx cf dev -- --port 8788 --local-upstream localhost:8788   # el Worker con dist/ en http://localhost:8788
cd worker && npx cf deploy        # deploy manual (requiere `npx cf auth login`)
```

`public/.assetsignore` deja afuera los `.br`/`.gz` de `scripts/compress.mjs` (Cloudflare comprime en el borde; siguen sirviendo para `npm run serve`). El `.wasm` de Verovio (~7 MB) está bajo el límite de 25 MiB por archivo.

En cada push a `main`, GitHub Actions (`.github/workflows/deploy.yml`) hace `npm ci`, build y `npm test`, y después `npx cf deploy` desde `worker/`. Secrets del repo: `CLOUDFLARE_API_TOKEN` (Workers Scripts Edit, Workers Routes Edit, D1 Edit, Account Settings Read) y `CLOUDFLARE_ACCOUNT_ID`.

Dominio: `partitura.com.ar` y `www.partitura.com.ar` son Custom Domains del Worker (`domains` en `worker/cloudflare.config.ts`); `workersDev: false` y `previewUrls: false`, así que no hay URL `workers.dev`. `www` redirige (301, conserva ruta y query) a `https://partitura.com.ar` con una Redirect Rule de la zona y «Always Use HTTPS» está activo; ambos son ajustes de la zona, fuera del repo:

```bash
cd worker
npx cf rulesets entrypoint get http_request_dynamic_redirect -z partitura.com.ar   # la regla www → apex
npx cf zones settings get always_use_https -z partitura.com.ar
npx cf dns records list -z partitura.com.ar
```

Agregar un hostname nuevo a `domains` crea registros DNS: el token de CI no tiene DNS Edit, así que ese primer deploy se hace en local (`npx cf deploy` con `cf auth login`); después CI solo reafirma los existentes.

Para un secret suelto (cf todavía no lo soporta): `npx wrangler secret put <NOMBRE> --name partitura` (desde `worker/`), o `cf deploy --secrets-file <archivo>`.

## API, D1 y login en local

La base es D1 `partitura` (id en `worker/cloudflare.config.ts`, binding `DB`). Las migraciones viven en `worker/migrations/` y se aplican con `cf` (mismo formato y tabla `d1_migrations` que Wrangler):

```bash
cd worker
npx cf d1 migrations apply 3210d781-f514-4838-9acc-6dff98d2f825 --local   # D1 local (.cloudflare/state), una vez y tras cada migración nueva
npx cf d1 migrations apply 3210d781-f514-4838-9acc-6dff98d2f825           # la remota (CI lo hace en cada deploy)
npx cf d1 migrations create <nombre>                                       # archivo nuevo, numerado
```

Secrets y variables locales en `worker/.dev.vars` (ignorado por git; `cf dev` lo lee):

```
BETTER_AUTH_SECRET=<openssl rand -base64 32>
DEV_MAGIC_LINKS=1
```

Con `DEV_MAGIC_LINKS=1` el enlace de acceso no se envía: se guarda en D1 local y se obtiene con `GET /api/dev/last-magic-link?email=<dirección>` (`{ url }`; solo existe con ese flag). Recorrido completo con curl (cookie jar):

```bash
npm run build && cd worker && npx cf dev -- --port 8788 --local-upstream localhost:8788
B=http://localhost:8788
curl -c jar -b jar -H "Origin: $B" -H 'Content-Type: application/json' -d '{"email":"ana@example.com","callbackURL":"/es/"}' $B/api/auth/sign-in/magic-link
curl -c jar -b jar "$(curl -s "$B/api/dev/last-magic-link?email=ana@example.com" | node -pe 'JSON.parse(require("fs").readFileSync(0)).url')"
curl -b jar $B/api/me
```

Los POST/PUT/DELETE necesitan `Origin` (CSRF). Google necesita `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` (en `.dev.vars` solo si se declaran; en producción, como secrets del Worker) con el redirect `<origen>/api/auth/callback/google`.

Secrets del Worker en producción: `BETTER_AUTH_SECRET` (cargado) y, cuando existan, `GOOGLE_CLIENT_ID` y `GOOGLE_CLIENT_SECRET`:

```bash
cd worker && npx wrangler secret put GOOGLE_CLIENT_ID --name partitura
```

**Correo**: el enlace sale por Cloudflare Email Service (binding `EMAIL`, remitente `no-reply@partitura.com.ar`). Requiere la zona `partitura.com.ar` activa en Cloudflare y el dominio dado de alta en Email Service (registros SPF/DKIM); en el plan Free de Workers solo se puede enviar a direcciones verificadas. Mientras tanto, pedir un enlace en producción responde 503 (`email_send_failed`).

Tests de la API sin servidor: `node --test test/worker-scores.test.mjs test/worker-auth.test.mjs` (incluidos en `npm test`; usan `node:sqlite` con las migraciones reales).

### Tests de cuentas en el navegador

`--local-upstream localhost:8788` hace falta desde que el Worker declara Custom Domains: sin él, `cf dev` reescribe la URL del pedido a `https://partitura.com.ar` y los enlaces de acceso apuntan a producción.

`test/account.spec.mjs` necesita la API: se corre contra `cf dev` (con `DEV_MAGIC_LINKS=1` en `worker/.dev.vars`) con una config de Playwright sin `webServer` y con `baseURL` apuntando al Worker (con la config de siempre, sobre `astro preview`, se saltea solo):

```bash
npm run build && (cd worker && npx cf dev -- --port 8788 --local-upstream localhost:8788)      # en otra terminal
echo "export default { testDir: '$PWD/test', testMatch: 'account.spec.mjs', workers: 1, use: { baseURL: 'http://localhost:8788', viewport: { width: 1440, height: 1000 } } };" > /tmp/pw-worker.config.mjs
npx playwright test -c /tmp/pw-worker.config.mjs
```

Cada test usa un email nuevo (el D1 local persiste) y su propio `CF-Connecting-IP` (el Worker limita los enlaces a 3 por minuto por IP).
