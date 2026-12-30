// A signed-in phone (main.js): the account's scores as a list, and one of them to read and play (`?score=<uid>`). It
// only reads `GET /api/workspace`; nothing here writes, so a score cannot be changed from a phone.
import { clearSessionCookie, currentUser } from './auth.js';
import { offerInstall } from './app-install.js';
import { startEditor } from './runtime.js';

function leave() {
  // The session is gone (expired, signed out elsewhere): back to the signed-out page.
  clearSessionCookie();
  location.reload();
}

async function workspace() {
  const response = await fetch('/api/workspace', { credentials: 'same-origin', cache: 'no-store' });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`workspace ${response.status}`);
  return response.json();
}

const scoreUrl = (uid) => {
  const url = new URL(location.href);
  if (uid) url.searchParams.set('score', uid);
  else url.searchParams.delete('score');
  return url.pathname + url.search.replace(/([?&])pro=(?=&|$)/, '$1pro');
};

function renderList(root, data) {
  const t = JSON.parse(root.dataset.strings);
  document.documentElement.classList.remove('phone-viewer'); // `?score=` of a score that is not there
  const body = root.querySelector('.mobile-library__body');
  const scores = data.scores.filter((one) => one && one.uid && !one.demo);
  const folders = Array.isArray(data.folders) ? data.folders : [];
  const known = new Set(folders.map((folder) => folder.id));
  const list = (items) => {
    const ul = document.createElement('ul');
    for (const one of items) {
      const link = document.createElement('a');
      link.href = scoreUrl(one.uid);
      link.append(Object.assign(document.createElement('strong'), { textContent: String(one.title || '').trim() || t.untitled }));
      if (one.author) link.append(Object.assign(document.createElement('span'), { textContent: one.author }));
      const li = document.createElement('li');
      li.append(link);
      ul.append(li);
    }
    return ul;
  };
  body.textContent = '';
  body.removeAttribute('aria-busy');
  document.fonts?.load("1rem 'Special Elite'");
  if (!scores.length) body.append(Object.assign(document.createElement('p'), { textContent: t.empty }));
  for (const folder of folders) {
    const inside = scores.filter((one) => one.folder === folder.id);
    if (inside.length) body.append(Object.assign(document.createElement('h3'), { textContent: folder.name }), list(inside));
  }
  const loose = scores.filter((one) => !known.has(one.folder));
  if (loose.length) body.append(list(loose));
}

// The real editor draws and plays the score, as on a published demo: a volatile document (never saved), its tools
// hidden and the sheet inert.
async function view(score, user, bindActions) {
  document.documentElement.classList.add('phone-viewer');
  window.ScoreStore = { remote: true, user, stored: null, save() {}, flush: () => Promise.resolve(), pending: () => 0, stop() {} };
  const stage = document.getElementById('scoreStage');
  stage.textContent = '';
  stage.classList.add('is-loading');
  for (const node of [stage, document.querySelector('.score-title'), document.querySelector('.score-author')]) node.inert = true;
  const { bindSiteActions } = await import('./site-actions.js');
  const { uid, updated, closed, folder, ...data } = score;
  data.tools = { ...data.tools, playback: true };
  await startEditor({ bindActions: bindActions(bindSiteActions), settings: true, chords: true, lyrics: true, maxParts: 4, initialDemo: { id: uid, score: data } });
}

export async function openPhoneAccount({ bindActions, fromSignIn = false }) {
  const root = document.getElementById('mobileLibrary');
  const message = root.querySelector('.mobile-library__message');
  const retry = root.querySelector('.mobile-library__retry');
  retry.onclick = () => location.reload();
  root.querySelector('.mobile-library__back').href = scoreUrl(null);
  try {
    const me = await currentUser();
    if (!me) return leave();
    const data = await workspace();
    if (!data) return leave();
    if (fromSignIn && window.gtag) window.gtag('event', 'account_login');
    const uid = new URLSearchParams(location.search).get('score');
    const score = uid && data.scores.find((one) => one && one.uid === uid);
    if (score) await view(score, me.user, bindActions);
    else {
      renderList(root, data);
      offerInstall(root);
    }
  } catch (error) {
    console.error(error);
    document.documentElement.classList.remove('phone-viewer');
    message.textContent = JSON.parse(root.dataset.strings).error;
    retry.hidden = false;
  }
}
