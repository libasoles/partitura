// The account button (AccountButton.astro), loaded by main.js only with ?pro, a session (`pa=1`) or the landing of a
// sign-in. Signed out: «Iniciar sesión» opens the dialog (Google or an email link). Signed in: the avatar opens a menu
// with the email, «Cerrar sesión» and «Eliminar cuenta».
import { ACCOUNT_KEY, clearSessionCookie, currentUser, deleteAccount, hasSessionCookie, sendMagicLink, signInGoogle, signOut } from './auth.js';
import { PHONE_QUERY } from './phone.js';
import { isPro, tidyProParam } from './pro.js';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function confirmDialog(options) {
  if (!window.ScoreConfirm) await import('./score-confirm.js');
  return window.ScoreConfirm.ask(options);
}

// Where a sign-in comes back: this same page (language, ?pro, ?score) with `auth=1`, or `auth=error` when it fails.
function returnUrl(result) {
  const url = new URL(location.href);
  url.searchParams.delete('error');
  url.searchParams.set('auth', result);
  return tidyProParam(url.pathname + url.search);
}

// What this browser keeps for the user: the outbox and the cached copy (remote-storage.js), and the remembered id.
async function forget(userId) {
  try { localStorage.removeItem(ACCOUNT_KEY); } catch (e) { /* storage unavailable */ }
  if (!userId) return;
  const { forgetUser } = await import('./remote-storage.js');
  await forgetUser(userId);
}

export function mountAccount({ authResult = null, authError = null } = {}) {
  const root = document.getElementById('account');
  if (!root) return;
  const t = JSON.parse(document.getElementById('accountStrings').textContent);
  const signInButton = document.getElementById('accountSignIn');
  const toggle = document.getElementById('accountToggle');
  const menu = document.getElementById('accountMenu');
  const dialog = document.getElementById('accountDialog');
  const errorBox = document.getElementById('accountError');
  const form = document.getElementById('accountEmailForm');
  const input = document.getElementById('accountEmailInput');
  const send = document.getElementById('accountSend');
  const google = document.getElementById('accountGoogle');
  let user = null;
  // A phone only signs in to an existing account; accounts are created from a computer.
  const loginOnly = () => window.matchMedia(PHONE_QUERY).matches;

  const message = (code) => t.errors[code] || t.errors.unknown;
  function showError(code) {
    errorBox.textContent = code ? message(code) : '';
    errorBox.hidden = !code;
  }
  function step(name) {
    dialog.querySelectorAll('[data-step]').forEach((one) => { one.hidden = one.dataset.step !== name; });
  }

  function showSignedOut() {
    if (!isPro()) {
      root.hidden = true;
      return;
    }
    root.hidden = false;
    toggle.hidden = true;
    signInButton.hidden = loginOnly(); // phones have their own button (MobileGate)
  }

  function showSignedIn(me) {
    user = me && me.user ? me.user : null;
    root.hidden = false;
    signInButton.hidden = true;
    toggle.hidden = false;
    const email = (user && user.email) || '';
    document.getElementById('accountEmail').textContent = email;
    document.getElementById('accountEmail').hidden = !email;
    const picture = toggle.querySelector('.account-picture');
    const initial = toggle.querySelector('.account-initial');
    initial.textContent = ((user && (user.name || user.email)) || '·').trim().charAt(0);
    if (user && user.image) {
      picture.onload = () => { picture.hidden = false; initial.hidden = true; };
      picture.onerror = () => { picture.hidden = true; initial.hidden = false; };
      picture.src = user.image;
    }
    toggle.setAttribute('aria-label', email ? `${t.menu}: ${email}` : t.menu);
  }

  // ---- signed out: the dialog ----

  function openDialog(code = null) {
    if (root.hidden) { // the dialog lives inside it (a phone without ?pro)
      root.hidden = false;
      signInButton.hidden = true;
      toggle.hidden = true;
    }
    dialog.querySelector('.account-note').textContent = loginOnly() ? t.loginNote : t.note;
    step('start');
    showError(code);
    send.disabled = false;
    send.textContent = t.sendLink;
    google.disabled = false;
    if (!dialog.open) dialog.showModal();
  }
  signInButton.addEventListener('click', () => openDialog());
  document.getElementById('accountDialogClose').addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (event) => { if (event.target === dialog) dialog.close(); });

  google.addEventListener('click', async () => {
    showError(null);
    google.disabled = true;
    try {
      await window.ScoreStore?.flush?.();
      await signInGoogle(returnUrl('1'), returnUrl('error'), { loginOnly: loginOnly() });
    } catch (error) {
      google.disabled = false;
      showError(error.code);
    }
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const email = input.value.trim();
    if (!email || !input.checkValidity()) {
      showError('invalid_email');
      input.focus();
      return;
    }
    showError(null);
    send.disabled = true;
    send.textContent = t.sending;
    try {
      await window.ScoreStore?.flush?.();
      const only = loginOnly();
      await sendMagicLink(email, t.lang, returnUrl('1'), returnUrl('error'), { loginOnly: only });
      document.getElementById('accountCheckBody').textContent = (only ? t.loginCheckBody : t.checkBody).replace('{email}', email);
      step('check');
    } catch (error) {
      showError(error.status === 400 && !t.errors[error.code] ? 'invalid_email' : error.code);
    } finally {
      send.disabled = false;
      send.textContent = t.sendLink;
    }
  });

  // ---- signed in: the menu ----

  function setMenu(open) {
    menu.hidden = !open;
    toggle.setAttribute('aria-expanded', String(open));
    if (open) menu.querySelector('[role=menuitem]').focus();
  }
  toggle.addEventListener('click', () => setMenu(menu.hidden));
  document.addEventListener('click', (event) => {
    if (!menu.hidden && !root.contains(event.target)) setMenu(false);
  });
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !menu.hidden) {
      event.preventDefault();
      setMenu(false);
      toggle.focus();
    }
    if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !menu.hidden) {
      event.preventDefault();
      const items = [...menu.querySelectorAll('[role=menuitem]')];
      const at = items.indexOf(document.activeElement);
      items[(at + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    }
  });

  // Back to the local store: what is still queued is uploaded first; if it cannot be, the person decides.
  document.getElementById('accountSignOut').addEventListener('click', async () => {
    setMenu(false);
    const store = window.ScoreStore;
    if (store && store.remote) {
      await Promise.race([Promise.resolve(store.flush()).catch(() => {}), wait(5000)]);
      if (store.pending() > 0) {
        const ok = await confirmDialog({ title: t.pendingTitle, description: t.pendingBody, confirm: t.pendingConfirm, cancel: t.cancel });
        if (!ok) return;
      }
      store.stop();
    }
    try { await signOut(); } catch (e) { clearSessionCookie(); }
    await forget(user ? user.id : store && store.user && store.user.id);
    location.reload();
  });

  document.getElementById('accountDelete').addEventListener('click', async () => {
    setMenu(false);
    const ok = await confirmDialog({ title: t.deleteTitle, description: t.deleteBody, confirm: t.deleteAccount, cancel: t.cancel });
    if (!ok) return;
    const store = window.ScoreStore;
    try {
      await deleteAccount();
    } catch (e) {
      if (window.SiteToast) window.SiteToast.show(t.deleteFailed, { variant: 'alert' });
      else window.alert(t.deleteFailed);
      return;
    }
    if (store && store.remote) store.stop();
    await forget(user ? user.id : store && store.user && store.user.id);
    location.reload();
  });

  // ---- initial state ----

  if (hasSessionCookie()) {
    showSignedIn(null); // the slot is taken at once; name and picture arrive with /api/me
    currentUser().then((me) => {
      if (me) showSignedIn(me);
      else showSignedOut();
    }, () => {
      const store = window.ScoreStore;
      if (store && store.user) showSignedIn({ user: store.user }); // offline: sign-out still works
    });
  } else {
    showSignedOut();
  }
  if (authResult === 'error') {
    root.hidden = false;
    signInButton.hidden = hasSessionCookie() || loginOnly();
    const code = /token/i.test(authError || '') ? 'link' : /sign_?up.?disabled/i.test(authError || '') ? 'no_account' : 'unknown';
    openDialog(code);
  }
  return { openDialog };
}
