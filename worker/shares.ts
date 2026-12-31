// Compartir una partitura en modo lectura. Toda partitura es privada hasta que su dueño crea un enlace
// (tabla `shares`, un token al azar por partitura) y vuelve a serlo al quitarlo. El enlace muestra siempre la última
// versión guardada en la nube.
import { json, UID } from './scores.ts';

const TOKEN = /^[\w-]{22}$/;

/** 128 bits al azar en base64url (22 caracteres): el enlace no se puede adivinar. */
function newToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function tokenOf(db: D1Database, userId: string, uid: string) {
  const row = await db.prepare('SELECT token FROM shares WHERE user_id = ? AND uid = ?').bind(userId, uid).first<{ token: string }>();
  return row ? row.token : null;
}

/** `/api/scores/:uid/share` (con sesión): GET el enlace actual, POST lo crea (idempotente), DELETE lo quita. */
export async function routeShares(request: Request, db: D1Database, userId: string, now = Date.now()): Promise<Response | null> {
  const match = /^\/api\/scores\/([^/]+)\/share$/.exec(new URL(request.url).pathname);
  if (!match) return null;
  const uid = match[1];
  if (!UID.test(uid)) return json({ error: 'invalid_uid' }, 400);
  if (request.method === 'GET') return json({ token: await tokenOf(db, userId, uid) });
  if (request.method === 'POST') {
    // Solo una partitura viva y propia; si ya estaba compartida conserva su enlace.
    await db
      .prepare(
        `INSERT INTO shares (token, user_id, uid, created) SELECT ?, user_id, uid, ? FROM scores WHERE user_id = ? AND uid = ? AND deleted = 0
         ON CONFLICT (user_id, uid) DO NOTHING`,
      )
      .bind(newToken(), now, userId, uid)
      .run();
    const token = await tokenOf(db, userId, uid);
    return token ? json({ token }) : json({ error: 'not_saved' }, 404);
  }
  if (request.method === 'DELETE') {
    await db.prepare('DELETE FROM shares WHERE user_id = ? AND uid = ?').bind(userId, uid).run();
    return json({ token: null });
  }
  return json({ error: 'method_not_allowed' }, 405);
}

/** Lo que no es la partitura en sí (su lugar en el espacio de trabajo y los patrones del dueño) no sale en el enlace. */
const PRIVATE_KEYS = ['uid', 'updated', 'closed', 'folder', 'demo', 'demoId', 'patterns'];

/** `GET /api/shared/:token`, sin sesión. No dice de quién es; un enlace quitado y uno inventado responden lo mismo. */
export async function readShared(request: Request, db: D1Database, token: string): Promise<Response> {
  const headers = { 'X-Robots-Tag': 'noindex, nofollow' };
  if (request.method !== 'GET') return json({ error: 'method_not_allowed' }, 405, headers);
  const row = TOKEN.test(token)
    ? await db
      .prepare('SELECT scores.data AS data FROM shares JOIN scores ON scores.user_id = shares.user_id AND scores.uid = shares.uid WHERE shares.token = ? AND scores.deleted = 0')
      .bind(token)
      .first<{ data: string | null }>()
    : null;
  if (!row || !row.data) return json({ error: 'not_found' }, 404, headers);
  const score = JSON.parse(row.data) as Record<string, unknown>;
  for (const key of PRIVATE_KEYS) delete score[key];
  return json({ score }, 200, headers);
}
