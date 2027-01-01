// The share button (ShareButton.astro), loaded by main.js only with a session: a score can be shared because it is in the
// cloud. score-editor.js shows the button for the open score. Every score is private until its owner creates the link here.
const COPIED_MS = 2000;

async function call(uid, method) {
  const response = await fetch(`/api/scores/${encodeURIComponent(uid)}/share`, { method, credentials: 'same-origin', cache: 'no-store' });
  if (response.status === 404) throw Object.assign(new Error('not_saved'), { code: 'not_saved' });
  if (!response.ok) throw new Error(`share ${response.status}`);
  return (await response.json()).token;
}

export function mountShare() {
  const button = document.getElementById('scoreShare');
  const popup = document.getElementById('sharePopup');
  if (!button || !popup) return;
  const t = JSON.parse(popup.dataset.strings);
  const note = popup.querySelector('.share-note');
  const row = popup.querySelector('.share-link');
  const input = popup.querySelector('#shareUrl');
  const copy = popup.querySelector('#shareCopy');
  const create = popup.querySelector('#shareCreate');
  const stop = popup.querySelector('#shareStop');
  const error = popup.querySelector('.account-error');
  let uid = null; // the score the popup was opened for
  let turn = 0; // an answer that arrives after another score's popup opened is dropped
  let copied = 0;

  function show(state, token = null) {
    note.textContent = t[state];
    row.hidden = stop.hidden = state !== 'shared';
    create.hidden = state !== 'private';
    error.hidden = true;
    input.value = token ? new URL(`${popup.dataset.path}?id=${token}`, location.origin).href : '';
    clearTimeout(copied);
    copy.classList.remove('is-copied');
  }

  async function run(method, before) {
    const mine = ++turn;
    create.disabled = stop.disabled = true;
    error.hidden = true;
    try {
      if (before) await before();
      const token = await call(uid, method);
      if (mine === turn) show(token ? 'shared' : 'private', token);
      return token;
    } catch (e) {
      if (mine === turn) {
        error.textContent = e.code === 'not_saved' ? t.notSaved : t.failed;
        error.hidden = false;
      }
      return undefined;
    } finally {
      if (mine === turn) create.disabled = stop.disabled = false;
    }
  }

  function place() {
    const anchor = button.getBoundingClientRect();
    const view = document.documentElement;
    // The button lives in the sidebar, often low on the page: the popup goes to its left and grows upward, so it never
    // falls off the viewport (content changes after opening) nor covers the button that closes it.
    popup.style.top = 'auto';
    popup.style.bottom = `${Math.max(8, view.clientHeight - anchor.bottom)}px`;
    popup.style.right = `${Math.max(16, view.clientWidth - anchor.left + 8)}px`;
  }

  // The button opens and closes it natively (`popovertarget`); each opening asks for the state of the open score.
  let resuming = false;
  popup.addEventListener('beforetoggle', (event) => {
    if (event.newState !== 'open') return;
    place();
    if (resuming) return;
    uid = window.scoreEditor.score.uid;
    show('loading');
    run('GET');
  });
  window.addEventListener('resize', () => { if (popup.matches(':popover-open')) place(); });

  create.addEventListener('click', async () => {
    // What was just written has to be in the cloud: the link reads it from there.
    const token = await run('POST', () => window.ScoreStore.flush());
    if (!token) return;
    copy.focus();
    if (window.gtag) window.gtag('event', 'score_share');
  });

  stop.addEventListener('click', async () => {
    if (!window.ScoreConfirm) await import('./score-confirm.js');
    const confirmed = await window.ScoreConfirm.ask({ title: t.stopTitle, description: t.stopBody, confirm: t.stop, cancel: t.cancel });
    // The dialog dismissed the popup: it comes back as it was, for the same score.
    if (!popup.matches(':popover-open')) {
      resuming = true;
      popup.showPopover();
      resuming = false;
    }
    if (confirmed) run('DELETE');
  });

  input.addEventListener('focus', () => input.select());
  copy.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(input.value);
    } catch (e) { // no permission: the link stays selected, to copy by hand
      input.focus();
      return;
    }
    copy.classList.add('is-copied');
    popup.querySelector('.share-status').textContent = t.copied;
    clearTimeout(copied);
    copied = setTimeout(() => {
      copy.classList.remove('is-copied');
      popup.querySelector('.share-status').textContent = '';
    }, COPIED_MS);
  });
}
