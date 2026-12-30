// Hands a score from another site (guitar-chords) to Partitura in the URL fragment: `#import=<data>`, the score JSON
// compressed with deflate-raw and written in base64url. The fragment never reaches the server, so no backend is needed
// and the score stays out of logs. Only the first HANDOFF_MEASURES measures travel, to keep the address short.
export const HANDOFF_MEASURES = 36;
const KEY = 'import';
const VERSION = 1;

async function pipe(bytes, stream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

function toBase64Url(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

const hasNotes = (score, M) => Array.from({ length: M.stavesOf(score) }, (_, staff) => M.measures(score, staff))
  .some((measures) => measures.some((measure) => measure?.some((figure) => !figure.rest)));

// The fragment for `score`, or null when it has no notes (nothing worth taking along). Works on a copy.
export async function encodeHandoff(score, M) {
  if (!score || !hasNotes(score, M)) return null;
  const copy = M.clone(score);
  M.pruneLower(copy);
  let cut = false;
  while (M.measures(copy).length > HANDOFF_MEASURES && M.removeMeasureAt(copy, M.measures(copy).length - 1)) cut = true;
  ['uid', 'closed', 'folder', 'demo', 'demoId', 'patterns'].forEach((key) => delete copy[key]);
  const payload = { v: VERSION, score: copy, ...(cut ? { cut: true } : {}) };
  const bytes = await pipe(new TextEncoder().encode(JSON.stringify(payload)), new CompressionStream('deflate-raw'));
  return `${KEY}=${toBase64Url(bytes)}`;
}

// `base` with the score in its fragment (keeps any fragment `base` already had); `base` alone without notes.
export async function handoffUrl(base, score, M) {
  const url = new URL(base);
  const data = await encodeHandoff(score, M);
  if (data) url.hash = url.hash && url.hash !== '#' ? `${url.hash.slice(1)}&${data}` : data;
  return url.href;
}

// The fragment parts other than the import (an old `pro` link has already moved to the query, see pro.js).
export function fragmentWithoutHandoff(hash) {
  return hash.replace(/^#/, '').split('&').filter((part) => part && !part.startsWith(KEY + '=')).join('&');
}

export function hasHandoff(hash) {
  return hash.replace(/^#/, '').split('&').some((part) => part.startsWith(KEY + '='));
}

// `{ score, cut }` from a fragment, or null if it has none or it cannot be read. The score still has to go through
// `sanitize`: it comes from outside.
export async function decodeHandoff(hash) {
  const part = hash.replace(/^#/, '').split('&').find((one) => one.startsWith(KEY + '='));
  if (!part) return null;
  try {
    const bytes = await pipe(fromBase64Url(part.slice(KEY.length + 1)), new DecompressionStream('deflate-raw'));
    const payload = JSON.parse(new TextDecoder().decode(bytes));
    if (payload?.v !== VERSION || !payload.score || typeof payload.score !== 'object') return null;
    return { score: payload.score, cut: payload.cut === true };
  } catch (e) {
    return null;
  }
}
