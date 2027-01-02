// Partituras en la nube (D1). Todas las rutas reciben el `userId` de la sesión; nunca del cuerpo.
// Una fila por partitura, last-write-wins por `updated` (ms) y lápidas (`deleted = 1`) para que un PUT viejo
// reintentado no resucite una partitura borrada. El servidor solo valida forma y tamaño: no interpreta la música
// (el cliente la pasa por `sanitize` al cargar).

export const UID = /^[\w-]{4,32}$/;
export const MAX_SCORE_BYTES = 1024 * 1024;
export const MAX_SCORES = 1000;
export const MAX_FOLDERS = 100;
export const MAX_BODY_BYTES = MAX_SCORE_BYTES + 64 * 1024;
/**
 * Tope de una petición en bloque (`/api/migrate`, `POST /api/scores`). El cliente parte la subida en tandas de unos
 * 4 MB; 16 MB deja margen sin acercarse a los 128 MB de memoria de un isolate (texto + objetos + JSON por fila).
 */
export const MAX_MIGRATE_BYTES = 16 * 1024 * 1024;
/** Un `updated` más adelantado que esto respecto del reloj del servidor se rechaza (bloquearía otras ediciones). */
export const MAX_CLOCK_SKEW = 24 * 60 * 60 * 1000;
/** D1 admite 100 parámetros por consulta: 4 por fila. */
const ROWS_PER_INSERT = 25;
const STATEMENT_BYTES = 1_900_000;

export interface Folder {
  id: string;
  name: string;
  collapsed?: true;
  /** Id de la carpeta que la contiene; sin él, está en la raíz. */
  parent?: string;
}

class HttpError extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) {
    super(String(body.error));
    this.status = status;
    this.body = body;
  }
}

const fail = (status: number, error: string, extra: Record<string, unknown> = {}) => new HttpError(status, { error, ...extra });

export function json(body: unknown, status = 200, headers: HeadersInit = {}) {
  const out = new Headers(headers);
  out.set('Content-Type', 'application/json; charset=utf-8');
  out.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify(body), { status, headers: out });
}

const encoder = new TextEncoder();
const byteLength = (text: string) => encoder.encode(text).length;

async function readJson(request: Request, limit: number): Promise<any> {
  const declared = Number(request.headers.get('Content-Length'));
  if (declared > limit) throw fail(413, 'too_large');
  const text = await request.text();
  if (byteLength(text) > limit) throw fail(413, 'too_large');
  try {
    return JSON.parse(text);
  } catch {
    throw fail(400, 'invalid_json');
  }
}

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

function checkUpdated(value: unknown, now: number) {
  if (!Number.isSafeInteger(value) || (value as number) < 0) throw fail(400, 'invalid_updated');
  if ((value as number) > now + MAX_CLOCK_SKEW) throw fail(400, 'updated_in_future');
  return value as number;
}

/** El JSON guardado de una partitura: el objeto tal cual, con su `uid` y `updated` (las columnas mandan). */
function scoreText(data: unknown, uid: string, updated: number) {
  if (!isObject(data)) throw fail(400, 'invalid_score');
  const text = JSON.stringify({ ...data, uid, updated });
  if (byteLength(text) > MAX_SCORE_BYTES) throw fail(413, 'score_too_large');
  return text;
}

/** Igual que `loadAll` (score-editor.js): se descartan las inválidas, nombre recortado a 60, hasta 100. */
export function cleanFolders(value: unknown): Folder[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw fail(400, 'invalid_folders');
  const seen = new Set<string>();
  const out: Folder[] = [];
  for (const one of value) {
    if (!isObject(one) || typeof one.id !== 'string' || !UID.test(one.id) || seen.has(one.id)) continue;
    if (typeof one.name !== 'string' || !one.name.trim()) continue;
    seen.add(one.id);
    out.push(Object.assign({ id: one.id, name: one.name.trim().slice(0, 60) }, one.collapsed === true ? { collapsed: true as const } : {}, typeof one.parent === 'string' ? { parent: one.parent } : {}));
    if (out.length >= MAX_FOLDERS) break;
  }
  return cleanParents(out);
}

/** Igual que `cleanParents` (src/client/folder-tree.js): quita un `parent` que no existe o que cierra un ciclo. */
function cleanParents(folders: Folder[]): Folder[] {
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  for (const folder of folders) {
    const seen = new Set([folder.id]);
    let up: Folder | undefined = folder;
    while (up?.parent) {
      if (seen.has(up.parent) || !byId.has(up.parent)) {
        delete up.parent;
        break;
      }
      seen.add(up.parent);
      up = byId.get(up.parent);
    }
  }
  return folders;
}

function cleanOrder(value: unknown): string[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw fail(400, 'invalid_order');
  return [...new Set(value.filter((uid): uid is string => typeof uid === 'string' && UID.test(uid)))].slice(0, MAX_SCORES * 2);
}

function parseJson<T>(text: unknown, fallback: T): T {
  if (typeof text !== 'string') return fallback;
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

interface ScoreRow {
  uid: string;
  data: string | null;
  updated: number;
  deleted: number;
}

async function current(db: D1Database, userId: string, uid: string) {
  const row = await db.prepare('SELECT uid, data, updated, deleted FROM scores WHERE user_id = ? AND uid = ?').bind(userId, uid).first<ScoreRow>();
  return row ? { data: parseJson(row.data, null), updated: row.updated, deleted: Boolean(row.deleted) } : null;
}

async function liveCount(db: D1Database, userId: string) {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM scores WHERE user_id = ? AND deleted = 0').bind(userId).first<{ n: number }>();
  return row ? Number(row.n) : 0;
}

export async function isMigrated(db: D1Database, userId: string) {
  return Boolean(await db.prepare('SELECT 1 AS one FROM migrations WHERE user_id = ?').bind(userId).first());
}

// --- Rutas ---

export async function getWorkspace(db: D1Database, userId: string) {
  const [rows, ws] = await Promise.all([
    db.prepare('SELECT uid, data, updated FROM scores WHERE user_id = ? AND deleted = 0 ORDER BY rowid').bind(userId).all<ScoreRow>(),
    db.prepare('SELECT active_uid, folders, "order" AS ord FROM workspaces WHERE user_id = ?').bind(userId).first<{ active_uid: string | null; folders: string | null; ord: string | null }>(),
  ]);
  const order = parseJson<string[]>(ws && ws.ord, []);
  const rank = new Map(order.map((uid, i) => [uid, i]));
  const list = (rows.results || [])
    .map((row, i) => ({ row, i }))
    .sort((a, b) => (rank.get(a.row.uid) ?? order.length + a.i) - (rank.get(b.row.uid) ?? order.length + b.i))
    .map(({ row }) => Object.assign(parseJson<Record<string, unknown>>(row.data, {}), { uid: row.uid, updated: row.updated }));
  const activeUid = ws && ws.active_uid;
  const active = Math.max(0, list.findIndex((one) => one.uid === activeUid));
  return { active, scores: list, folders: cleanFolders(parseJson(ws && ws.folders, [])) };
}

/** Números de la página de cuenta, contados en D1 sin leer las partituras. `recent`: editadas en los últimos 30 días. */
export async function getStats(db: D1Database, userId: string, now = Date.now()) {
  const [counts, ws] = await Promise.all([
    db
      .prepare('SELECT COUNT(*) AS scores, COUNT(CASE WHEN updated >= ? THEN 1 END) AS recent FROM scores WHERE user_id = ? AND deleted = 0')
      .bind(now - 30 * 24 * 60 * 60 * 1000, userId)
      .first<{ scores: number; recent: number }>(),
    db.prepare('SELECT folders FROM workspaces WHERE user_id = ?').bind(userId).first<{ folders: string | null }>(),
  ]);
  return { scores: counts?.scores ?? 0, recent: counts?.recent ?? 0, folders: cleanFolders(parseJson(ws && ws.folders, [])).length };
}

export async function putScore(db: D1Database, userId: string, uid: string, request: Request, now = Date.now()) {
  if (!UID.test(uid)) throw fail(400, 'invalid_uid');
  const body = await readJson(request, MAX_BODY_BYTES);
  if (!isObject(body)) throw fail(400, 'invalid_body');
  const updated = checkUpdated(body.updated, now);
  const text = scoreText(body.data, uid, updated);
  const before = await current(db, userId, uid);
  if ((!before || before.deleted) && (await liveCount(db, userId)) >= MAX_SCORES) throw fail(403, 'too_many_scores');
  const result = await db
    .prepare(
      `INSERT INTO scores (user_id, uid, data, updated, deleted) VALUES (?, ?, ?, ?, 0)
       ON CONFLICT (user_id, uid) DO UPDATE SET data = excluded.data, updated = excluded.updated, deleted = 0
       WHERE (scores.deleted = 0 AND excluded.updated >= scores.updated) OR (scores.deleted = 1 AND excluded.updated > scores.updated)`,
    )
    .bind(userId, uid, text, updated)
    .run();
  if (!result.meta || !result.meta.changes) throw fail(409, 'stale', { current: await current(db, userId, uid) });
  return { uid, updated };
}

export async function deleteScore(db: D1Database, userId: string, uid: string, url: URL, now = Date.now()) {
  if (!UID.test(uid)) throw fail(400, 'invalid_uid');
  const raw = url.searchParams.get('updated');
  const updated = checkUpdated(raw === null || raw === '' ? NaN : Number(raw), now);
  const result = await db
    .prepare(
      `INSERT INTO scores (user_id, uid, data, updated, deleted) VALUES (?, ?, NULL, ?, 1)
       ON CONFLICT (user_id, uid) DO UPDATE SET data = NULL, updated = excluded.updated, deleted = 1
       WHERE excluded.updated >= scores.updated`,
    )
    .bind(userId, uid, updated)
    .run();
  if (!result.meta || !result.meta.changes) {
    const stored = await current(db, userId, uid);
    // Ya borrada (con una lápida más nueva): el borrado es idempotente.
    if (!stored || stored.deleted) return { uid, updated: stored ? stored.updated : updated };
    throw fail(409, 'stale', { current: stored });
  }
  // El enlace para compartir se va con la partitura: si después reaparece (un PUT más nuevo), vuelve privada.
  await db.prepare('DELETE FROM shares WHERE user_id = ? AND uid = ?').bind(userId, uid).run();
  return { uid, updated };
}

export async function putWorkspace(db: D1Database, userId: string, request: Request) {
  const body = await readJson(request, 512 * 1024);
  if (!isObject(body)) throw fail(400, 'invalid_body');
  const activeUid = body.activeUid == null ? null : body.activeUid;
  if (activeUid !== null && (typeof activeUid !== 'string' || !UID.test(activeUid))) throw fail(400, 'invalid_uid');
  const folders = cleanFolders(body.folders);
  const order = cleanOrder(body.order);
  await db
    .prepare(
      `INSERT INTO workspaces (user_id, active_uid, folders, "order") VALUES (?, ?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET active_uid = excluded.active_uid, folders = excluded.folders, "order" = excluded."order"`,
    )
    .bind(userId, activeUid, JSON.stringify(folders), JSON.stringify(order))
    .run();
  return { activeUid, folders, order };
}

interface Row {
  uid: string;
  updated: number;
  text: string;
  bytes: number;
}

export interface Rejected {
  uid: string | null;
  index: number;
  error: string;
}

/**
 * Valida una por una las partituras de una subida en bloque (migración o su continuación): las válidas pasan a filas y
 * el resto queda en `rejected` con su motivo, sin frenar a las demás. Un `updated` adelantado se recorta a `now` (una
 * migración no debe trabarse por el reloj de un navegador). El tope de 1000 vivas acepta hasta llenarlo, en el orden
 * recibido, y rechaza lo que sigue con `too_many_scores`.
 */
function prepareRows(list: unknown[], existing: Set<string>, now: number) {
  const rows: Row[] = [];
  const rejected: Rejected[] = [];
  const seen = new Set<string>();
  let live = existing.size;
  list.forEach((one, index) => {
    const uid = isObject(one) && typeof one.uid === 'string' ? one.uid : null;
    const reject = (error: string) => rejected.push({ uid, index, error });
    if (!isObject(one) || uid === null || !UID.test(uid)) return reject('invalid_uid');
    if (seen.has(uid)) return reject('duplicate_uid');
    let updated: number;
    try {
      updated = one.updated === undefined ? now : Math.min(checkUpdated(one.updated, Infinity), now);
    } catch (error) {
      return reject(error instanceof HttpError ? String(error.body.error) : 'invalid_updated');
    }
    let text: string;
    try {
      text = scoreText(one, uid, updated);
    } catch (error) {
      return reject(error instanceof HttpError ? String(error.body.error) : 'invalid_score');
    }
    if (!existing.has(uid)) {
      if (live >= MAX_SCORES) return reject('too_many_scores');
      live += 1;
    }
    seen.add(uid);
    rows.push({ uid, updated, text, bytes: byteLength(text) });
  });
  return { rows, rejected };
}

/**
 * Sentencias de inserción con last-write-wins: hasta 25 filas (100 parámetros, el tope de D1) y hasta ~1,9 MB de datos
 * por sentencia (D1 limita cada fila a 2 MB; se agrupan por tamaño para no armar sentencias enormes).
 */
function insertStatements(db: D1Database, userId: string, rows: Row[]) {
  const statements: D1PreparedStatement[] = [];
  let chunk: Row[] = [];
  let bytes = 0;
  const push = () => {
    if (!chunk.length) return;
    statements.push(
      db
        .prepare(
          `INSERT INTO scores (user_id, uid, data, updated, deleted) VALUES ${chunk.map(() => '(?, ?, ?, ?, 0)').join(', ')}
           ON CONFLICT (user_id, uid) DO UPDATE SET data = excluded.data, updated = excluded.updated, deleted = 0
           WHERE (scores.deleted = 0 AND excluded.updated >= scores.updated) OR (scores.deleted = 1 AND excluded.updated > scores.updated)`,
        )
        .bind(...chunk.flatMap((row) => [userId, row.uid, row.text, row.updated])),
    );
    chunk = [];
    bytes = 0;
  };
  for (const row of rows) {
    const size = row.bytes;
    if (chunk.length >= ROWS_PER_INSERT || (chunk.length && bytes + size > STATEMENT_BYTES)) push();
    chunk.push(row);
    bytes += size;
  }
  push();
  return statements;
}

async function liveUids(db: D1Database, userId: string) {
  return new Set(((await db.prepare('SELECT uid FROM scores WHERE user_id = ? AND deleted = 0').bind(userId).all<{ uid: string }>()).results || []).map((one) => one.uid));
}

/**
 * Sube las partituras locales de quien se registra. La fila de `migrations` va en el mismo batch (una transacción de
 * D1) que las partituras válidas y el workspace: si ya existe, falla todo el batch y responde 409, así la migración
 * ocurre una sola vez. Cada partitura se valida por separado: responde `{ uids, rejected: [{ uid, index, error }] }`.
 * El cliente manda en esta petición solo una parte (hasta unos MB) y el resto con `POST /api/scores`; `order` y
 * `activeUid` describen el workspace completo.
 */
export async function migrate(db: D1Database, userId: string, request: Request, now = Date.now()) {
  const body = await readJson(request, MAX_MIGRATE_BYTES);
  if (!isObject(body) || !Array.isArray(body.scores)) throw fail(400, 'invalid_body');
  if (await isMigrated(db, userId)) throw fail(409, 'already_migrated');

  // Si ya había algo en la nube (p. ej. una migración anterior que falló y se siguió en remoto), se suma sin pisar.
  const ws = await db.prepare('SELECT active_uid, folders, "order" AS ord FROM workspaces WHERE user_id = ?').bind(userId).first<{ active_uid: string | null; folders: string | null; ord: string | null }>();
  const { rows, rejected } = prepareRows(body.scores, await liveUids(db, userId), now);
  let activeUid: string | null = typeof body.activeUid === 'string' && UID.test(body.activeUid) ? body.activeUid : null;
  if (!activeUid && rows.length) {
    const wanted = Number.isInteger(body.active) ? (body.scores as unknown[])[body.active as number] : null;
    const uid = isObject(wanted) && typeof wanted.uid === 'string' ? wanted.uid : null;
    activeUid = rows.some((row) => row.uid === uid) ? uid : rows[0].uid;
  }
  const keptFolders = cleanFolders(parseJson(ws && ws.folders, []));
  const folders = cleanFolders([...keptFolders, ...cleanFolders(body.folders).filter((f) => !keptFolders.some((k) => k.id === f.id))]);
  const keptOrder = cleanOrder(parseJson(ws && ws.ord, []));
  const order = cleanOrder([...keptOrder, ...cleanOrder(body.order), ...rows.map((row) => row.uid)]);

  const statements = [db.prepare('INSERT INTO migrations (user_id, at, count) VALUES (?, ?, ?)').bind(userId, now, rows.length), ...insertStatements(db, userId, rows)];
  statements.push(
    db
      .prepare(
        `INSERT INTO workspaces (user_id, active_uid, folders, "order") VALUES (?, ?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET active_uid = COALESCE(workspaces.active_uid, excluded.active_uid), folders = excluded.folders, "order" = excluded."order"`,
      )
      .bind(userId, activeUid, JSON.stringify(folders), JSON.stringify(order)),
  );
  try {
    await db.batch(statements);
  } catch (error) {
    if (/UNIQUE|PRIMARY KEY|constraint/i.test(String(error instanceof Error ? error.message : error))) throw fail(409, 'already_migrated');
    throw error;
  }
  return { uids: rows.map((row) => row.uid), rejected };
}

/**
 * `POST /api/scores` `{ scores }`: varias partituras de una vez, con las mismas reglas que un PUT por partitura
 * (last-write-wins, tope de 1000) validadas una por una. La usa el cliente para el resto de una migración que no
 * entra en una petición y para lo que otra pestaña guardó durante ella. No toca el workspace ni la migración.
 */
export async function putScores(db: D1Database, userId: string, request: Request, now = Date.now()) {
  const body = await readJson(request, MAX_MIGRATE_BYTES);
  if (!isObject(body) || !Array.isArray(body.scores)) throw fail(400, 'invalid_body');
  const { rows, rejected } = prepareRows(body.scores, await liveUids(db, userId), now);
  const statements = insertStatements(db, userId, rows);
  if (statements.length) await db.batch(statements);
  return { uids: rows.map((row) => row.uid), rejected };
}

/** Borra la cuenta y todo lo suyo (sesiones y cuentas de proveedor caen en cascada con el usuario). */
export async function deleteAccount(db: D1Database, userId: string) {
  await db.batch([
    db.prepare('DELETE FROM shares WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM scores WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM workspaces WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM migrations WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM "session" WHERE "userId" = ?').bind(userId),
    db.prepare('DELETE FROM "account" WHERE "userId" = ?').bind(userId),
    db.prepare('DELETE FROM "user" WHERE "id" = ?').bind(userId),
  ]);
  return { deleted: true };
}

/** Rutas de partituras: devuelve null si el camino no es suyo. */
export async function routeScores(request: Request, db: D1Database, userId: string): Promise<Response | null> {
  const url = new URL(request.url);
  const { pathname } = url;
  const method = request.method;
  try {
    if (pathname === '/api/workspace') {
      if (method === 'GET') return json(await getWorkspace(db, userId));
      if (method === 'PUT') return json(await putWorkspace(db, userId, request));
      return json({ error: 'method_not_allowed' }, 405);
    }
    if (pathname === '/api/stats') {
      if (method === 'GET') return json(await getStats(db, userId));
      return json({ error: 'method_not_allowed' }, 405);
    }
    const match = /^\/api\/scores\/([^/]+)$/.exec(pathname);
    if (match) {
      const uid = decodeURIComponent(match[1]);
      if (method === 'PUT') return json(await putScore(db, userId, uid, request));
      if (method === 'DELETE') return json(await deleteScore(db, userId, uid, url));
      return json({ error: 'method_not_allowed' }, 405);
    }
    if (pathname === '/api/scores') {
      if (method === 'POST') return json(await putScores(db, userId, request));
      return json({ error: 'method_not_allowed' }, 405);
    }
    if (pathname === '/api/migrate') {
      if (method === 'POST') return json(await migrate(db, userId, request));
      return json({ error: 'method_not_allowed' }, 405);
    }
    if (pathname === '/api/account') {
      if (method === 'DELETE') return json(await deleteAccount(db, userId));
      return json({ error: 'method_not_allowed' }, 405);
    }
    return null;
  } catch (error) {
    if (error instanceof HttpError) return json(error.body, error.status);
    throw error;
  }
}
