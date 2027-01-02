// El Worker completo (worker/index.ts: Better Auth + rutas) contra un D1 sobre node:sqlite: enlace por email en modo
// desarrollo, cookie `pa`, /api/me, CSRF y el 503 sin proveedor de correo. Necesita `npm ci --prefix worker`.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { createD1 } from './d1-shim.mjs';

const ready = existsSync(new URL('../worker/node_modules/better-auth/package.json', import.meta.url));
const worker = ready ? (await import('../worker/index.ts')).default : null;
const skip = ready ? false : 'sin worker/node_modules (npm ci --prefix worker)';

const ORIGIN = 'https://partitura.com.ar';
const assets = { fetch: async () => new Response('asset') };

function setup(extra = {}) {
  const env = { DB: createD1(), ASSETS: assets, BETTER_AUTH_SECRET: 'x'.repeat(40), ...extra };
  const jar = new Map();
  async function req(path, { method = 'GET', body, origin = ORIGIN, headers = {} } = {}) {
    const h = new Headers(headers);
    if (body !== undefined) h.set('Content-Type', 'application/json');
    if (origin && method !== 'GET') h.set('Origin', origin);
    if (jar.size) h.set('Cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
    const response = await worker.fetch(new Request(path.startsWith('http') ? path : ORIGIN + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: h, redirect: 'manual' }), env);
    const cookies = response.headers.getSetCookie();
    for (const cookie of cookies) {
      const [pair, ...attrs] = cookie.split(';');
      const name = pair.slice(0, pair.indexOf('='));
      const value = pair.slice(pair.indexOf('=') + 1);
      const gone = !value || attrs.some((a) => /max-age=0/i.test(a.trim()));
      if (gone) jar.delete(name); else jar.set(name, value);
    }
    return { response, cookies, status: response.status, json: () => response.clone().json() };
  }
  return { env, jar, req };
}

async function signIn(req, email = 'ana@example.com', lang) {
  const sent = await req('/api/auth/sign-in/magic-link', { method: 'POST', body: { email, callbackURL: '/en/?score=abcd', metadata: lang ? { lang } : undefined } });
  assert.equal(sent.status, 200, await sent.response.clone().text());
  const link = await req(`/api/dev/last-magic-link?email=${encodeURIComponent(email)}`);
  assert.equal(link.status, 200);
  const { url } = await link.json();
  assert.match(url, /\/api\/auth\/magic-link\/verify\?token=/);
  return req(url);
}

test('magic link en desarrollo: crea la sesión, pone `pa` y /api/me responde', { skip }, async () => {
  const { req, jar } = setup({ DEV_MAGIC_LINKS: '1' });
  const anon = await req('/api/me');
  assert.equal(anon.status, 401);
  assert.match(anon.cookies.join('\n'), /^pa=; Path=\/; Max-Age=0; SameSite=Lax; Secure/m);

  const verify = await signIn(req);
  assert.equal(verify.status, 302);
  assert.match(verify.response.headers.get('Location'), /\/en\/\?score=abcd$/);
  const session = verify.cookies.find((c) => c.startsWith('__Secure-better-auth.session_token='));
  assert.ok(session, verify.cookies.join('\n'));
  assert.match(session, /HttpOnly/i);
  assert.match(session, /Secure/i);
  assert.match(session, /SameSite=Lax/i);
  const pa = verify.cookies.find((c) => c.startsWith('pa=1'));
  assert.ok(pa);
  assert.doesNotMatch(pa, /HttpOnly/i);
  assert.match(pa, /Max-Age=2592000/);
  assert.equal(jar.get('pa'), '1');

  const me = await req('/api/me');
  assert.equal(me.status, 200);
  const body = await me.json();
  assert.equal(body.user.email, 'ana@example.com');
  assert.equal(body.migrated, false);
  assert.ok(body.user.id);

  // Con sesión, las rutas de partituras funcionan y `migrated` cambia tras migrar.
  assert.equal((await req('/api/migrate', { method: 'POST', body: { active: 0, scores: [{ uid: 'loc01', title: 'x', updated: 1 }], folders: [] } })).status, 200);
  assert.equal((await (await req('/api/me')).json()).migrated, true);
  assert.equal((await req('/api/migrate', { method: 'POST', body: { active: 0, scores: [], folders: [] } })).status, 409);

  const out = await req('/api/auth/sign-out', { method: 'POST', body: {} });
  assert.equal(out.status, 200);
  assert.ok(out.cookies.some((c) => /^pa=; Path=\/; Max-Age=0/.test(c)), out.cookies.join('\n'));
  assert.equal(jar.has('pa'), false);
  assert.equal((await req('/api/me')).status, 401);
});

test('el enlace sirve una sola vez', { skip }, async () => {
  const { req, jar } = setup({ DEV_MAGIC_LINKS: '1' });
  await req('/api/auth/sign-in/magic-link', { method: 'POST', body: { email: 'b@example.com', callbackURL: '/es/' } });
  const { url } = await (await req('/api/dev/last-magic-link?email=b@example.com')).json();
  assert.ok((await req(url)).cookies.some((c) => c.startsWith('pa=1')));
  jar.clear();
  const again = await req(url);
  assert.ok(!again.cookies.some((c) => c.startsWith('pa=1')));
});

test('sin proveedor de correo, pedir el enlace responde 503; con un envío que falla, también', { skip }, async () => {
  const { req } = setup();
  const res = await req('/api/auth/sign-in/magic-link', { method: 'POST', body: { email: 'c@example.com', callbackURL: '/es/' } });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, 'email_unavailable');
  assert.equal((await req('/api/dev/last-magic-link')).status, 404);

  const sent = [];
  const failing = setup({ EMAIL: { send: async () => { throw Object.assign(new Error('domain not onboarded'), { code: 'E_SENDER_DOMAIN_NOT_AVAILABLE' }); } }, EMAIL_FROM: 'no-reply@partitura.com.ar' });
  const fail = await failing.req('/api/auth/sign-in/magic-link', { method: 'POST', body: { email: 'c@example.com', callbackURL: '/es/' } });
  assert.equal(fail.status, 503);
  assert.equal((await fail.json()).error, 'email_send_failed');

  const working = setup({ EMAIL: { send: async (m) => { sent.push(m); } }, EMAIL_FROM: 'no-reply@partitura.com.ar' });
  const ok = await working.req('/api/auth/sign-in/magic-link', { method: 'POST', body: { email: 'd@example.com', callbackURL: '/pt/' } });
  assert.equal(ok.status, 200);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'd@example.com');
  assert.match(sent[0].subject, /Seu link/);
  assert.match(sent[0].text, /magic-link\/verify\?token=/);

  const french = await working.req('/api/auth/sign-in/magic-link', { method: 'POST', body: { email: 'g@example.com', callbackURL: '/fr/' } });
  assert.equal(french.status, 200);
  assert.match(sent[1].subject, /Votre lien/);
});

test('con BREVO_API_KEY el enlace sale por la API de Brevo (antes que Email Service); un error de Brevo da 503', { skip }, async () => {
  const realFetch = globalThis.fetch;
  const calls = [];
  let status = 201;
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://api.brevo.com/')) { calls.push({ url: String(url), init }); return new Response('{}', { status }); }
    return realFetch(url, init);
  };
  try {
    const emailService = [];
    const { req } = setup({ BREVO_API_KEY: 'k-test', EMAIL: { send: async (m) => { emailService.push(m); } }, EMAIL_FROM: 'no-reply@partitura.com.ar' });
    const ok = await req('/api/auth/sign-in/magic-link', { method: 'POST', body: { email: 'e@example.com', callbackURL: '/en/' } });
    assert.equal(ok.status, 200);
    assert.equal(emailService.length, 0);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(calls[0].init.headers['api-key'], 'k-test');
    const body = JSON.parse(calls[0].init.body);
    assert.deepEqual(body.sender, { email: 'no-reply@partitura.com.ar', name: 'Partitura' });
    assert.deepEqual(body.to, [{ email: 'e@example.com' }]);
    assert.match(body.subject, /sign-in link/);
    assert.match(body.textContent, /magic-link\/verify\?token=/);
    status = 401;
    const fail = await req('/api/auth/sign-in/magic-link', { method: 'POST', body: { email: 'f@example.com', callbackURL: '/es/' } });
    assert.equal(fail.status, 503);
    assert.equal((await fail.json()).error, 'email_send_failed');
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('Google sin secrets responde 503 sin romper', { skip }, async () => {
  const { req } = setup({ DEV_MAGIC_LINKS: '1' });
  const res = await req('/api/auth/sign-in/social', { method: 'POST', body: { provider: 'google', callbackURL: '/es/' } });
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, 'google_unavailable');
});

test('Google con secrets devuelve la URL de autorización con el callback del origen', { skip }, async () => {
  const { req } = setup({ GOOGLE_CLIENT_ID: 'id.apps.googleusercontent.com', GOOGLE_CLIENT_SECRET: 'secret' });
  const res = await req('/api/auth/sign-in/social', { method: 'POST', body: { provider: 'google', callbackURL: '/es/' } });
  assert.equal(res.status, 200);
  const { url } = await res.json();
  assert.match(url, /^https:\/\/accounts\.google\.com\//);
  assert.equal(new URL(url).searchParams.get('redirect_uri'), `${ORIGIN}/api/auth/callback/google`);
});

test('CSRF: sin Origin o con uno ajeno, los pedidos que cambian algo se rechazan', { skip }, async () => {
  const { req } = setup({ DEV_MAGIC_LINKS: '1' });
  assert.equal((await req('/api/migrate', { method: 'POST', body: {}, origin: null })).status, 403);
  assert.equal((await req('/api/scores/abcd1', { method: 'PUT', body: {}, origin: 'https://evil.example' })).status, 403);
  assert.equal((await req('/api/auth/sign-in/magic-link', { method: 'POST', body: { email: 'e@example.com' }, origin: 'https://evil.example' })).status, 403);
  // Mismo origen sin sesión: pasa el control y responde 401.
  assert.equal((await req('/api/migrate', { method: 'POST', body: {} })).status, 401);
  // Otro origen de confianza (el dominio final) también pasa.
  assert.equal((await req('/api/migrate', { method: 'POST', body: {}, origin: 'https://partitura.com.ar' })).status, 401);
});

test('rate limit de envíos por email', { skip }, async () => {
  const limiter = (max, counts = new Map()) => ({ limit: async ({ key }) => { counts.set(key, (counts.get(key) || 0) + 1); return { success: counts.get(key) <= max }; } });
  const { req } = setup({ DEV_MAGIC_LINKS: '1', MAIL_LIMIT: limiter(3), AUTH_LIMIT: limiter(100) });
  const statuses = [];
  for (let i = 0; i < 4; i++) statuses.push((await req('/api/auth/sign-in/magic-link', { method: 'POST', body: { email: 'f@example.com', callbackURL: '/es/' } })).status);
  assert.deepEqual(statuses, [200, 200, 200, 429]);
});

test('lo que no es /api sigue yendo a los assets', { skip }, async () => {
  const { req } = setup();
  const res = await req('/es/');
  assert.equal(await res.response.text(), 'asset');
  assert.equal((await req('/api/nada')).status, 401);
});

test('login solo (teléfonos): sin cuenta no sale enlace ni se crea; con cuenta, entra', { skip }, async () => {
  const { req, env, jar } = setup({ DEV_MAGIC_LINKS: '1' });
  const ask = (email) => req('/api/auth/sign-in/magic-link', { method: 'POST', body: { email, callbackURL: '/es/', metadata: { loginOnly: true } } });
  const unknown = await ask('nadie@example.com');
  assert.equal(unknown.status, 200);
  assert.equal((await req('/api/dev/last-magic-link?email=nadie@example.com')).status, 404);
  await signIn(req, 'ana@example.com');
  jar.clear();
  assert.equal((await ask('Ana@Example.com')).status, 200);
  const { url } = await (await req('/api/dev/last-magic-link?email=ana@example.com')).json();
  assert.ok((await req(url)).cookies.some((c) => c.startsWith('pa=1')));
  assert.equal((await env.DB.prepare('SELECT COUNT(*) AS n FROM "user"').first()).n, 1);
});

test('Google: pide crear la cuenta salvo en un login solo', { skip }, async () => {
  const { req, env } = setup({ GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret' });
  const stateOf = async (loginOnly) => {
    const res = await req('/api/auth/sign-in/social', { method: 'POST', body: { provider: 'google', callbackURL: '/es/', loginOnly } });
    assert.equal(res.status, 200, await res.response.clone().text());
    const state = new URL((await res.json()).url).searchParams.get('state');
    const row = await env.DB.prepare('SELECT value FROM "verification" WHERE identifier LIKE ?').bind(`%${state}`).first();
    assert.ok(row, 'state guardado');
    return JSON.parse(row.value);
  };
  assert.equal((await stateOf(false)).requestSignUp, true);
  assert.equal((await stateOf(true)).requestSignUp, false);
});
