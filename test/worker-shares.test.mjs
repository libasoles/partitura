// Compartir por enlace (worker/shares.ts) con el Worker completo sobre node:sqlite: privada por defecto, solo el dueño
// crea o quita el enlace y cualquiera que lo tenga lee la partitura sin sesión. Necesita `npm ci --prefix worker`.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { createD1 } from './d1-shim.mjs';
import { routeScores } from '../worker/scores.ts';
import { readShared, routeShares } from '../worker/shares.ts';

const ORIGIN = 'https://partitura.com.ar';
const ready = existsSync(new URL('../worker/node_modules/better-auth/package.json', import.meta.url));
const skip = ready ? false : 'sin worker/node_modules (npm ci --prefix worker)';

const reply = async (response) => ({ status: response.status, headers: response.headers, body: await response.json() });
const request = (method, path, body) => new Request(ORIGIN + path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
const scores = async (db, user, method, path, body) => reply(await routeScores(request(method, path, body), db, user));
const share = async (db, user, method, uid = 'abcd1') => reply(await routeShares(request(method, `/api/scores/${uid}/share`), db, user));
const read = async (db, token) => reply(await readShared(request('GET', `/api/shared/${token}`), db, token));
const save = (db, user, updated, extra = {}) => scores(db, user, 'PUT', '/api/scores/abcd1', { data: { title: 'Uno', rows: [[]], ...extra }, updated });

test('una partitura es privada hasta crear el enlace, y el enlace muestra la última versión sin datos del dueño', async () => {
  const db = createD1();
  await save(db, 'u1', 100, { folder: 'fold1', closed: true, patterns: [{ events: [] }] });
  assert.equal((await share(db, 'u1', 'GET')).body.token, null);

  const { body: { token } } = await share(db, 'u1', 'POST');
  assert.match(token, /^[\w-]{22}$/);
  assert.equal((await share(db, 'u1', 'POST')).body.token, token, 'crear de nuevo conserva el enlace');
  assert.equal((await share(db, 'u1', 'GET')).body.token, token);

  const first = await read(db, token);
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, { score: { title: 'Uno', rows: [[]] } });
  assert.match(first.headers.get('X-Robots-Tag'), /noindex/);

  await save(db, 'u1', 200, { title: 'Dos' });
  assert.equal((await read(db, token)).body.score.title, 'Dos');
});

test('nadie comparte ni deja de compartir la partitura de otro; una que no está en la nube no se comparte', async () => {
  const db = createD1();
  await save(db, 'u1', 100);
  assert.equal((await share(db, 'u2', 'POST')).status, 404);
  const { body: { token } } = await share(db, 'u1', 'POST');
  assert.equal((await share(db, 'u2', 'GET')).body.token, null);
  await share(db, 'u2', 'DELETE');
  assert.equal((await read(db, token)).status, 200);
  assert.equal((await share(db, 'u1', 'POST', 'nohay')).body.error, 'not_saved');
  assert.equal((await share(db, 'u1', 'POST', 'a')).status, 400);
  for (const bad of ['x', 'abcd1', 'A'.repeat(22), "' OR 1=1 --"]) assert.equal((await read(db, bad)).status, 404);
});

test('dejar de compartir, borrar la partitura o la cuenta anulan el enlace', async () => {
  const db = createD1();
  await save(db, 'u1', 100);
  const old = (await share(db, 'u1', 'POST')).body.token;
  await share(db, 'u1', 'DELETE');
  assert.equal((await read(db, old)).status, 404);

  const next = (await share(db, 'u1', 'POST')).body.token;
  assert.notEqual(next, old);
  await scores(db, 'u1', 'DELETE', '/api/scores/abcd1?updated=200');
  assert.equal((await read(db, next)).status, 404);
  await save(db, 'u1', 300); // reaparece privada
  assert.equal((await read(db, next)).status, 404);
  assert.equal((await share(db, 'u1', 'GET')).body.token, null);

  const last = (await share(db, 'u1', 'POST')).body.token;
  await scores(db, 'u1', 'DELETE', '/api/account');
  assert.equal((await read(db, last)).status, 404);
  assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM shares').first()).n, 0);
});

test('en el Worker: leer un enlace no pide sesión; crearlo, sí', { skip }, async () => {
  const worker = (await import('../worker/index.ts')).default;
  const env = { DB: createD1(), ASSETS: { fetch: async () => new Response('asset') }, BETTER_AUTH_SECRET: 'x'.repeat(40) };
  await save(env.DB, 'u1', 100);
  const { body: { token } } = await share(env.DB, 'u1', 'POST');
  assert.equal((await worker.fetch(request('GET', `/api/shared/${token}`), env)).status, 200);
  const anon = (method) => worker.fetch(new Request(`${ORIGIN}/api/scores/abcd1/share`, { method, headers: { Origin: ORIGIN } }), env);
  assert.equal((await anon('POST')).status, 401);
  assert.equal((await anon('GET')).status, 401);
  assert.equal((await anon('DELETE')).status, 401);
});
