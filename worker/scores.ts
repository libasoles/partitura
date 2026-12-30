// Partituras en la nube (D1). Todas las rutas reciben el `userId` de la sesión; nunca del cuerpo.
// Una fila por partitura, last-write-wins por `updated` (ms) y lápidas (`deleted = 1`) para que un PUT viejo
// reintentado no resucite una partitura borrada. El servidor solo valida forma y tamaño: no interpreta la música
// (el cliente la pasa por `sanitize` al cargar).

export const UID = /^[\w-]{4,32}$/;
export const MAX_SCORE_BYTES = 1024 * 1024;
export const MAX_SCORES = 1000;
export const MAX_FOLDERS = 100;
export const MAX_BODY_BYTES = MAX_SCORE_BYTES + 64 * 1024;
export const MAX_MIGRATE_BYTES = 48 * 1024 * 1024;
/** Un `updated` más adelantado que esto respecto del reloj del servidor se rechaza (bloquearía otras ediciones). */
export const MAX_CLOCK_SKEW = 24 * 60 * 60 * 1000;
/** D1 admite 100 parámetros por consulta: 4 por fila. */
const ROWS_PER_INSERT = 25;

export interface Folder {
  id: string;
  name: string;
  collapsed?: true;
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
    out.push(Object.assign({ id: one.id, name: one.name.trim().slice(0, 60) }, one.collapsed === true ? { collapsed: true as const } : {}));
    if (out.length >= MAX_FOLDERS) break;
  }
  return out;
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

/**
 * Sube de una vez las partituras locales de quien se registra. La fila de `migrations` va en el mismo batch (una
 * transacción de D1): si ya existe, falla todo el batch y responde 409, así la migración ocurre una sola vez.
 */
export async function migrate(db: D1Database, userId: string, request: Request, now = Date.now()) {
  const body = await readJson(request, MAX_MIGRATE_BYTES);
  if (!isObject(body) || !Array.isArray(body.scores)) throw fail(400, 'invalid_body');
  if (body.scores.length > MAX_SCORES) throw fail(403, 'too_many_scores');
  if (await isMigrated(db, userId)) throw fail(409, 'already_migrated');
  const seen = new Set<string>();
  const rows = body.scores.map((one: unknown, i: number) => {
    if (!isObject(one) || typeof one.uid !== 'string' || !UID.test(one.uid)) throw fail(400, 'invalid_uid', { index: i });
    if (seen.has(one.uid)) throw fail(400, 'duplicate_uid', { index: i });
    seen.add(one.uid);
    const updated = one.updated === undefined ? now : checkUpdated(one.updated, now);
    return { uid: one.uid, updated, text: scoreText(one, one.uid, updated) };
  });
  const index = Number.isInteger(body.active) ? (body.active as number) : 0;
  const activeUid = rows.length ? rows[Math.min(Math.max(index, 0), rows.length - 1)].uid : null;

  // Si ya había algo en la nube (p. ej. una migración anterior que falló y se siguió en remoto), se suma sin pisar.
  const ws = await db.prepare('SELECT active_uid, folders, "order" AS ord FROM workspaces WHERE user_id = ?').bind(userId).first<{ active_uid: string | null; folders: string | null; ord: string | null }>();
  const existing = new Set(((await db.prepare('SELECT uid FROM scores WHERE user_id = ? AND deleted = 0').bind(userId).all<{ uid: string }>()).results || []).map((one) => one.uid));
  const fresh = rows.filter((row: { uid: string }) => !existing.has(row.uid)).length;
  if (existing.size + fresh > MAX_SCORES) throw fail(403, 'too_many_scores');
  const keptFolders = cleanFolders(parseJson(ws && ws.folders, []));
  const folders = cleanFolders([...keptFolders, ...cleanFolders(body.folders).filter((f) => !keptFolders.some((k) => k.id === f.id))]);
  const keptOrder = cleanOrder(parseJson(ws && ws.ord, []));
  const order = [...new Set([...keptOrder, ...rows.map((row: { uid: string }) => row.uid)])];

  const statements = [db.prepare('INSERT INTO migrations (user_id, at, count) VALUES (?, ?, ?)').bind(userId, now, rows.length)];
  for (let i = 0; i < rows.length; i += ROWS_PER_INSERT) {
    const chunk = rows.slice(i, i + ROWS_PER_INSERT);
    statements.push(
      db
        .prepare(
          `INSERT INTO scores (user_id, uid, data, updated, deleted) VALUES ${chunk.map(() => '(?, ?, ?, ?, 0)').join(', ')}
           ON CONFLICT (user_id, uid) DO UPDATE SET data = excluded.data, updated = excluded.updated, deleted = 0
           WHERE (scores.deleted = 0 AND excluded.updated >= scores.updated) OR (scores.deleted = 1 AND excluded.updated > scores.updated)`,
        )
        .bind(...chunk.flatMap((row: { uid: string; text: string; updated: number }) => [userId, row.uid, row.text, row.updated])),
    );
  }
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
  return { uids: rows.map((row: { uid: string }) => row.uid) };
}

/** Borra la cuenta y todo lo suyo (sesiones y cuentas de proveedor caen en cascada con el usuario). */
export async function deleteAccount(db: D1Database, userId: string) {
  await db.batch([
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
    const match = /^\/api\/scores\/([^/]+)$/.exec(pathname);
    if (match) {
      const uid = decodeURIComponent(match[1]);
      if (method === 'PUT') return json(await putScore(db, userId, uid, request));
      if (method === 'DELETE') return json(await deleteScore(db, userId, uid, url));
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
