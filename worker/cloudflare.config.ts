// Despliegue en Cloudflare Workers con el CLI `cf` (sin config de Wrangler). Los assets salen de dist/ (Astro,
// salida estática); el directorio se declara en wrangler.config.ts porque cloudflare.config.ts no lo admite.
import { bindings, defineConfig } from 'cf/config';
import * as entrypoint from './index.ts' with { type: 'cf-worker' };

export default defineConfig({
  worker: {
    name: 'partitura',
    entrypoint,
    compatibilityDate: '2026-12-29',
    // Better Auth usa AsyncLocalStorage (node:async_hooks).
    compatibilityFlags: ['nodejs_compat'],
    // Custom Domains: cf deploy los crea (con sus registros DNS y certificados) y en cada deploy los reafirma.
    // www redirige a partitura.com.ar con una Redirect Rule de la zona, antes del Worker (ver AGENTS.md, «Hosting»).
    domains: ['partitura.com.ar', 'www.partitura.com.ar'],
    // Sin <nombre>.<subdominio>.workers.dev ni URLs de versión/preview: el sitio solo se sirve en su dominio.
    workersDev: false,
    previewUrls: false,
    assets: {
      // Astro usa trailingSlash: 'always' y build.format 'directory' (/es/ -> es/index.html).
      htmlHandling: 'force-trailing-slash',
      notFoundHandling: '404-page',
      // Solo la API pasa por el Worker; los archivos estáticos se sirven directo.
      runWorkerFirst: ['/api/*'],
    },
    env: {
      ASSETS: bindings.assets(),
      // Cuentas (Better Auth) y partituras en la nube. Migraciones en migrations/ (cf d1 migrations apply <id>).
      DB: bindings.d1({ name: 'partitura', id: '3210d781-f514-4838-9acc-6dff98d2f825' }),
      // Rate limit de /api/auth/* por IP y de envíos de enlace por email (por dirección y por IP).
      AUTH_LIMIT: bindings.rateLimit({ namespace: '2101', simple: { limit: 30, period: 60 } }),
      MAIL_LIMIT: bindings.rateLimit({ namespace: '2102', simple: { limit: 3, period: 60 } }),
      // Email Service: el remitente debe ser de un dominio dado de alta (partitura.com.ar). Mientras no lo esté,
      // el envío falla y /api/auth/sign-in/magic-link responde 503 `email_send_failed`.
      EMAIL: bindings.sendEmail({ allowedSenderAddresses: ['no-reply@partitura.com.ar'] }),
      EMAIL_FROM: bindings.text('no-reply@partitura.com.ar'),
      // Solo desarrollo: worker/.dev.vars lo pone en 1 y los enlaces se guardan en D1 (/api/dev/last-magic-link) en
      // vez de enviarse. En producción queda en 0.
      DEV_MAGIC_LINKS: bindings.text('0'),
      // BETTER_AUTH_SECRET es obligatorio (secret del Worker; en local, worker/.dev.vars).
      BETTER_AUTH_SECRET: bindings.secret(),
      // GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET son opcionales: se cargan como secrets del Worker y, mientras no
      // existan, el login con Google responde 503. No se declaran acá para que el deploy no los exija.
    },
  },
});
