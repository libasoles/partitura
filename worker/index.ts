// Worker de partitura.com.ar: sirve el sitio estático (dist/, vía el binding ASSETS) y la API de cuentas y partituras
// en la nube. Solo /api/* pasa por acá antes que los assets (runWorkerFirst en cloudflare.config.ts); el resto lo
// resuelven los assets directamente, con _headers, _redirects y 404.html.
//
// /api/auth/*  Better Auth (Google, enlace por email, sesión, sign-out) — auth.ts
// /api/me, /api/workspace, /api/scores (POST), /api/scores/:uid, /api/migrate, /api/account — scores.ts (exigen sesión)
// /api/scores/:uid/share — enlace de solo lectura de una partitura (exige sesión); /api/shared/:token la lee, sin sesión — shares.ts
// /api/dev/last-magic-link — solo con DEV_MAGIC_LINKS=1 (desarrollo local)
import { createAuth, devLinks, hasGoogle, isLocalOrigin, mailSender, presenceCookie, trustedOrigins, withPresenceCookie, type AuthEnv, type AuthRequestState } from './auth.ts';
import { lastDevMagicLink } from './email.ts';
import { isMigrated, json, routeScores } from './scores.ts';
import { readShared, routeShares } from './shares.ts';

interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env extends AuthEnv {
  ASSETS: Fetcher;
  /** Por IP, para todo /api/auth/*. */
  AUTH_LIMIT?: RateLimiter;
  /** Envíos de enlace por email: por dirección y por IP. */
  MAIL_LIMIT?: RateLimiter;
}

const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

async function limited(limiter: RateLimiter | undefined, key: string) {
  if (!limiter) return false;
  try {
    return !(await limiter.limit({ key })).success;
  } catch {
    return false;
  }
}

const tooMany = () => json({ error: 'rate_limited' }, 429, { 'Retry-After': '60' });

async function handleAuth(request: Request, env: Env, url: URL, secure: boolean, ip: string) {
  if (await limited(env.AUTH_LIMIT, `ip:${ip}`)) return tooMany();
  if (!env.BETTER_AUTH_SECRET) return json({ error: 'auth_unavailable' }, 503);
  const path = url.pathname.slice('/api/auth'.length);
  if (request.method === 'POST' && path === '/sign-in/magic-link') {
    if (!mailSender(env)) return json({ error: 'email_unavailable' }, 503);
    let email = '';
    let loginOnly = false;
    try {
      const body = await request.clone().json();
      email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
      loginOnly = body?.metadata?.loginOnly === true;
    } catch {
      // Better Auth responde el error de validación.
    }
    if ((await limited(env.MAIL_LIMIT, `ip:${ip}`)) || (email && (await limited(env.MAIL_LIMIT, `email:${email}`)))) return tooMany();
    // Login solo (teléfonos): sin cuenta no sale ningún enlace. La respuesta es la misma, así no revela quién la tiene.
    if (loginOnly && email && !(await env.DB.prepare('SELECT 1 FROM "user" WHERE email = ?').bind(email).first())) return json({ status: true });
  }
  if (request.method === 'POST' && path === '/sign-in/social') {
    let body: Record<string, unknown> | null = null;
    try {
      body = await request.clone().json();
    } catch {}
    if (body?.provider === 'google' && !hasGoogle(env)) return json({ error: 'google_unavailable' }, 503);
    // Google no crea cuentas por sí solo (disableImplicitSignUp en auth.ts): acá se pide, salvo en un login solo.
    if (body) {
      const headers = new Headers(request.headers);
      headers.delete('Content-Length');
      request = new Request(request.url, { method: 'POST', headers, body: JSON.stringify({ ...body, requestSignUp: body.loginOnly !== true }) });
    }
  }
  const state: AuthRequestState = {};
  const auth = createAuth(env, request, state);
  const response = await auth.handler(request);
  if (state.mailError) return json({ error: 'email_send_failed' }, 503);
  return withPresenceCookie(response, secure);
}

async function handleApi(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const secure = url.protocol === 'https:';
  const ip = request.headers.get('CF-Connecting-IP') || 'local';

  // CSRF: un pedido que cambia algo tiene que venir de una página de un origen de confianza (fetch siempre manda
  // Origin en POST/PUT/DELETE). Las cookies son SameSite=Lax, esto cubre además subdominios y navegadores viejos.
  if (STATE_CHANGING.has(request.method)) {
    const origin = request.headers.get('Origin');
    const allowed = origin && (trustedOrigins(url.origin).includes(origin) || (isLocalOrigin(url.origin) && isLocalOrigin(origin)));
    if (!allowed) return json({ error: 'forbidden_origin' }, 403);
  }

  if (url.pathname.startsWith('/api/auth/')) return handleAuth(request, env, url, secure, ip);

  if (url.pathname === '/api/dev/last-magic-link') {
    if (!devLinks(env)) return json({ error: 'not_found' }, 404);
    const row = await lastDevMagicLink(env.DB, url.searchParams.get('email'));
    return row ? json(row) : json({ error: 'not_found' }, 404);
  }

  const shared = /^\/api\/shared\/([^/]+)$/.exec(url.pathname);
  if (shared) return readShared(request, env.DB, shared[1]);

  if (!env.BETTER_AUTH_SECRET) return json({ error: 'auth_unavailable' }, 503);
  const auth = createAuth(env, request);
  const result = await auth.api.getSession({ headers: request.headers, returnHeaders: true });
  const session = result && result.response;
  if (!session || !session.user) {
    // Sin sesión: el cliente deja de creer que la tiene.
    return json({ error: 'unauthorized' }, 401, { 'Set-Cookie': presenceCookie(0, secure) });
  }
  const userId = session.user.id;
  let response: Response | null;
  if (url.pathname === '/api/me') {
    response = request.method === 'GET'
      ? json({ user: { id: userId, email: session.user.email, name: session.user.name, image: session.user.image ?? null }, migrated: await isMigrated(env.DB, userId) })
      : json({ error: 'method_not_allowed' }, 405);
  } else {
    response = (await routeShares(request, env.DB, userId)) ?? await routeScores(request, env.DB, userId);
  }
  if (!response) return json({ error: 'not_found' }, 404);
  // Better Auth puede renovar la sesión al leerla: se reenvían sus cookies (y `pa` con la misma duración).
  const refreshed = result.headers && result.headers.getSetCookie ? result.headers.getSetCookie() : [];
  if (refreshed.length) {
    for (const cookie of refreshed) response.headers.append('Set-Cookie', cookie);
    return withPresenceCookie(response, secure);
  }
  return response;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, env);
      } catch (error) {
        console.error('api error', error instanceof Error ? error.stack || error.message : error);
        return json({ error: 'internal' }, 500);
      }
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
