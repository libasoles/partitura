// Rutas de partituras del Worker (worker/scores.ts) contra un D1 sobre node:sqlite con las migraciones reales.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createD1 } from './d1-shim.mjs';
import { MAX_SCORE_BYTES, routeScores } from '../worker/scores.ts';

const ORIGIN = 'https://partitura.com.ar';

function call(db, user, method, path, body) {
  const init = { method, headers: { 'Content-Type': 'application/json' } };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  return routeScores(new Request(ORIGIN + path, init), db, user).then(async (response) => ({ status: response.status, body: await response.json() }));
}

const score = (title, extra = {}) => ({ title, rows: [[]], ...extra });

test('PUT guarda y GET /api/workspace devuelve la forma de loadAll', async () => {
  const db = createD1();
  const put = await call(db, 'u1', 'PUT', '/api/scores/abcd1', { data: score('Uno', { closed: true }), updated: 100 });
  assert.equal(put.status, 200);
  const ws = await call(db, 'u1', 'GET', '/api/workspace');
  assert.equal(ws.status, 200);
  assert.equal(ws.body.active, 0);
  assert.deepEqual(ws.body.folders, []);
  assert.equal(ws.body.scores.length, 1);
  assert.equal(ws.body.scores[0].uid, 'abcd1');
  assert.equal(ws.body.scores[0].updated, 100);
  assert.equal(ws.body.scores[0].title, 'Uno');
  assert.equal(ws.body.scores[0].closed, true);
});

test('last-write-wins: un PUT más viejo responde 409 con la versión del servidor', async () => {
  const db = createD1();
  assert.equal((await call(db, 'u1', 'PUT', '/api/scores/abcd1', { data: score('Nueva'), updated: 200 })).status, 200);
  const old = await call(db, 'u1', 'PUT', '/api/scores/abcd1', { data: score('Vieja'), updated: 100 });
  assert.equal(old.status, 409);
  assert.equal(old.body.error, 'stale');
  assert.equal(old.body.current.updated, 200);
  assert.equal(old.body.current.data.title, 'Nueva');
  assert.equal(old.body.current.deleted, false);
  // Igual `updated` (reintento del mismo guardado) se acepta.
  assert.equal((await call(db, 'u1', 'PUT', '/api/scores/abcd1', { data: score('Igual'), updated: 200 })).status, 200);
  const ws = await call(db, 'u1', 'GET', '/api/workspace');
  assert.equal(ws.body.scores[0].title, 'Igual');
});

test('lápidas: un PUT viejo o del mismo instante no resucita; uno más nuevo sí', async () => {
  const db = createD1();
  await call(db, 'u1', 'PUT', '/api/scores/abcd1', { data: score('A'), updated: 100 });
  const del = await call(db, 'u1', 'DELETE', '/api/scores/abcd1?updated=200');
  assert.equal(del.status, 200);
  assert.equal((await call(db, 'u1', 'GET', '/api/workspace')).body.scores.length, 0);
  const late = await call(db, 'u1', 'PUT', '/api/scores/abcd1', { data: score('A'), updated: 150 });
  assert.equal(late.status, 409);
  assert.equal(late.body.current.deleted, true);
  assert.equal((await call(db, 'u1', 'PUT', '/api/scores/abcd1', { data: score('A'), updated: 200 })).status, 409);
  // Borrar otra vez es idempotente.
  assert.equal((await call(db, 'u1', 'DELETE', '/api/scores/abcd1?updated=120')).status, 200);
  assert.equal((await call(db, 'u1', 'PUT', '/api/scores/abcd1', { data: score('Revive'), updated: 300 })).status, 200);
  assert.equal((await call(db, 'u1', 'GET', '/api/workspace')).body.scores[0].title, 'Revive');
});

test('borrar con un updated más viejo que la partitura viva responde 409', async () => {
  const db = createD1();
  await call(db, 'u1', 'PUT', '/api/scores/abcd1', { data: score('A'), updated: 500 });
  const del = await call(db, 'u1', 'DELETE', '/api/scores/abcd1?updated=400');
  assert.equal(del.status, 409);
  assert.equal(del.body.current.updated, 500);
  assert.equal((await call(db, 'u1', 'DELETE', '/api/scores/abcd1')).status, 400);
});

test('un borrado sin partitura previa deja una lápida que frena un PUT viejo', async () => {
  const db = createD1();
  assert.equal((await call(db, 'u1', 'DELETE', '/api/scores/abcd1?updated=300')).status, 200);
  assert.equal((await call(db, 'u1', 'PUT', '/api/scores/abcd1', { data: score('A'), updated: 100 })).status, 409);
});

test('aislamiento entre usuarios', async () => {
  const db = createD1();
  await call(db, 'u1', 'PUT', '/api/scores/abcd1', { data: score('De u1'), updated: 100 });
  await call(db, 'u1', 'PUT', '/api/workspace', { activeUid: 'abcd1', folders: [{ id: 'fold1', name: 'Mía' }], order: ['abcd1'] });
  const other = await call(db, 'u2', 'GET', '/api/workspace');
  assert.deepEqual(other.body, { active: 0, scores: [], folders: [] });
  // El mismo uid en otra cuenta es otra partitura, y un PUT viejo de u2 no choca con la de u1.
  assert.equal((await call(db, 'u2', 'PUT', '/api/scores/abcd1', { data: score('De u2'), updated: 50 })).status, 200);
  assert.equal((await call(db, 'u2', 'DELETE', '/api/scores/abcd1?updated=60')).status, 200);
  const mine = await call(db, 'u1', 'GET', '/api/workspace');
  assert.equal(mine.body.scores[0].title, 'De u1');
  assert.deepEqual(mine.body.folders, [{ id: 'fold1', name: 'Mía' }]);
});

test('PUT /api/workspace: orden de pestañas, activa y carpetas como loadAll', async () => {
  const db = createD1();
  for (const [i, uid] of ['aaaa1', 'bbbb2', 'cccc3'].entries()) await call(db, 'u1', 'PUT', `/api/scores/${uid}`, { data: score(uid), updated: 10 + i });
  const put = await call(db, 'u1', 'PUT', '/api/workspace', {
    activeUid: 'bbbb2',
    order: ['cccc3', 'aaaa1', 'nope!', 'bbbb2'],
    folders: [{ id: 'fold1', name: '  Ejercicios  ', collapsed: true }, { id: 'x', name: 'corta' }, { id: 'fold2', name: '   ' }, { id: 'fold3', name: 'a'.repeat(80) }],
  });
  assert.equal(put.status, 200);
  const ws = (await call(db, 'u1', 'GET', '/api/workspace')).body;
  assert.deepEqual(ws.scores.map((one) => one.uid), ['cccc3', 'aaaa1', 'bbbb2']);
  assert.equal(ws.active, 2);
  assert.deepEqual(ws.folders, [{ id: 'fold1', name: 'Ejercicios', collapsed: true }, { id: 'fold3', name: 'a'.repeat(60) }]);
  // Una partitura nueva que no está en el orden va al final.
  await call(db, 'u1', 'PUT', '/api/scores/dddd4', { data: score('d'), updated: 20 });
  assert.deepEqual((await call(db, 'u1', 'GET', '/api/workspace')).body.scores.map((one) => one.uid), ['cccc3', 'aaaa1', 'bbbb2', 'dddd4']);
  assert.equal((await call(db, 'u1', 'PUT', '/api/workspace', { activeUid: 'no válido' })).status, 400);
  assert.equal((await call(db, 'u1', 'PUT', '/api/workspace', { folders: 'x' })).status, 400);
});

test('migrate: una sola vez; la segunda responde 409 y no duplica', async () => {
  const db = createD1();
  const body = {
    active: 1,
    scores: [score('Uno', { uid: 'loc01', updated: 10 }), score('Dos', { uid: 'loc02', updated: 20, folder: 'fold1' })],
    folders: [{ id: 'fold1', name: 'Clases' }],
  };
  const first = await call(db, 'u1', 'POST', '/api/migrate', body);
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.uids, ['loc01', 'loc02']);
  const ws = (await call(db, 'u1', 'GET', '/api/workspace')).body;
  assert.deepEqual(ws.scores.map((one) => one.title), ['Uno', 'Dos']);
  assert.equal(ws.active, 1);
  assert.equal(ws.scores[1].folder, 'fold1');
  assert.deepEqual(ws.folders, [{ id: 'fold1', name: 'Clases' }]);

  const again = await call(db, 'u1', 'POST', '/api/migrate', { ...body, scores: [...body.scores, score('Tres', { uid: 'loc03', updated: 30 })] });
  assert.equal(again.status, 409);
  assert.equal(again.body.error, 'already_migrated');
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM scores').get().n, 2);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM migrations').get().n, 1);
});

test('migrate: si la fila de migración ya existe, el batch entero se revierte', async () => {
  const db = createD1();
  // Simula una carrera: otra petición migró entre el chequeo y el batch.
  db.sqlite.prepare('INSERT INTO migrations (user_id, at, count) VALUES (?, ?, ?)').run('u1', 1, 0);
  const original = db.prepare.bind(db);
  let skipped = false;
  db.prepare = (sql) => (!skipped && sql.startsWith('SELECT 1 AS one FROM migrations') ? ((skipped = true), original('SELECT 1 AS one WHERE 0 AND ? IS NOT NULL')) : original(sql));
  const res = await call(db, 'u1', 'POST', '/api/migrate', { active: 0, scores: [score('x', { uid: 'loc01', updated: 1 })], folders: [] });
  assert.equal(res.status, 409);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM scores').get().n, 0);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM workspaces').get().n, 0);
});

test('migrate: sin partituras también marca la cuenta como migrada; suma a lo que ya estaba sin pisar lo más nuevo', async () => {
  const empty = createD1();
  assert.equal((await call(empty, 'u1', 'POST', '/api/migrate', { active: 0, scores: [], folders: [] })).status, 200);
  assert.equal((await call(empty, 'u1', 'POST', '/api/migrate', { active: 0, scores: [], folders: [] })).status, 409);

  const db = createD1();
  await call(db, 'u1', 'PUT', '/api/scores/loc01', { data: score('En la nube'), updated: 500 });
  await call(db, 'u1', 'PUT', '/api/workspace', { activeUid: 'loc01', order: ['loc01'], folders: [{ id: 'cloud', name: 'Nube' }] });
  const res = await call(db, 'u1', 'POST', '/api/migrate', { active: 1, scores: [score('Local vieja', { uid: 'loc01', updated: 100 }), score('Local', { uid: 'loc02', updated: 100 })], folders: [{ id: 'local', name: 'Local' }] });
  assert.equal(res.status, 200);
  const ws = (await call(db, 'u1', 'GET', '/api/workspace')).body;
  assert.deepEqual(ws.scores.map((one) => one.title), ['En la nube', 'Local']);
  assert.equal(ws.active, 0);
  assert.deepEqual(ws.folders.map((f) => f.id), ['cloud', 'local']);
});

test('migrate: muchas partituras en pocas sentencias (límite de parámetros de D1)', async () => {
  const db = createD1();
  const scores = Array.from({ length: 60 }, (_, i) => score(`n${i}`, { uid: `loc${String(i).padStart(3, '0')}`, updated: i }));
  const original = db.prepare.bind(db);
  let maxParams = 0;
  db.prepare = (sql) => {
    const statement = original(sql);
    const bind = statement.bind.bind(statement);
    statement.bind = (...params) => ((maxParams = Math.max(maxParams, params.length)), bind(...params));
    return statement;
  };
  assert.equal((await call(db, 'u1', 'POST', '/api/migrate', { active: 0, scores, folders: [] })).status, 200);
  assert.ok(maxParams <= 100, `${maxParams} parámetros`);
  assert.equal((await call(db, 'u1', 'GET', '/api/workspace')).body.scores.length, 60);
});

test('validación de uid, cuerpo, tamaño y updated', async () => {
  const db = createD1();
  assert.equal((await call(db, 'u1', 'PUT', '/api/scores/abc', { data: score('x'), updated: 1 })).status, 400);
  assert.equal((await call(db, 'u1', 'PUT', '/api/scores/a%2Fb%2Fc%2Fd', { data: score('x'), updated: 1 })).status, 400);
  assert.equal((await call(db, 'u1', 'PUT', '/api/scores/abcd1', '{no json')).status, 400);
  assert.equal((await call(db, 'u1', 'PUT', '/api/scores/abcd1', { data: [1, 2], updated: 1 })).status, 400);
  assert.equal((await call(db, 'u1', 'PUT', '/api/scores/abcd1', { data: score('x'), updated: 'ayer' })).status, 400);
  assert.equal((await call(db, 'u1', 'PUT', '/api/scores/abcd1', { data: score('x'), updated: Date.now() + 3 * 864e5 })).status, 400);
  const big = await call(db, 'u1', 'PUT', '/api/scores/abcd1', { data: score('x', { pad: 'x'.repeat(MAX_SCORE_BYTES) }), updated: 1 });
  assert.equal(big.status, 413);
  assert.equal((await call(db, 'u1', 'POST', '/api/migrate', { scores: [score('x', { uid: 'bad uid' })] })).status, 400);
  assert.equal((await call(db, 'u1', 'POST', '/api/migrate', { scores: [score('x', { uid: 'same1' }), score('y', { uid: 'same1' })] })).status, 400);
  assert.equal((await call(db, 'u1', 'POST', '/api/migrate', { scores: 'x' })).status, 400);
  // Nada de lo rechazado se guardó, ni marcó la migración.
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM scores').get().n, 0);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM migrations').get().n, 0);
});

test('rutas desconocidas y métodos', async () => {
  const db = createD1();
  assert.equal(await routeScores(new Request(ORIGIN + '/api/otra'), db, 'u1'), null);
  assert.equal((await call(db, 'u1', 'GET', '/api/scores/abcd1')).status, 405);
  assert.equal((await call(db, 'u1', 'GET', '/api/migrate')).status, 405);
});

test('DELETE /api/account borra todo lo del usuario y nada de otro', async () => {
  const db = createD1();
  const now = new Date().toISOString();
  for (const id of ['u1', 'u2']) {
    db.sqlite.prepare('INSERT INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, ?, ?)').run(id, id, `${id}@x.test`, now, now);
    db.sqlite.prepare('INSERT INTO "session" (id, expiresAt, token, createdAt, updatedAt, userId) VALUES (?, ?, ?, ?, ?, ?)').run(`s-${id}`, now, `t-${id}`, now, now, id);
    await call(db, id, 'PUT', '/api/scores/abcd1', { data: score(id), updated: 1 });
    await call(db, id, 'POST', '/api/migrate', { scores: [] });
  }
  assert.equal((await call(db, 'u1', 'DELETE', '/api/account')).status, 200);
  for (const table of ['scores', 'workspaces', 'migrations']) assert.equal(db.sqlite.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = 'u1'`).get().n, 0, table);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM "user"').get().n, 1);
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM "session"').get().n, 1);
  assert.equal(db.sqlite.prepare("SELECT COUNT(*) AS n FROM scores WHERE user_id = 'u2'").get().n, 1);
});
