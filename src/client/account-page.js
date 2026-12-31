// The account page (AccountPage.astro): who is signed in, how many scores they have, and deleting the account. Without
// the session cookie it only shows the way to sign in and never calls the API.
import { accountStats, clearSessionCookie, currentUser, deleteAccount, forgetAccount, hasSessionCookie, ACCOUNT_KEY } from './auth.js';
import { isPro } from './pro.js';

const byId = (id) => document.getElementById(id);
const page = byId('accountPage');
const home = page.dataset.home + (isPro() ? '?pro' : '');
// Every way back to the editor (page and header) keeps ?pro.
if (isPro()) document.querySelectorAll(`a[href="${page.dataset.home}"]`).forEach((link) => { link.href = home; });

let user = null;

function showSignedOut() {
  byId('accountPageIn').hidden = true;
  byId('accountPageBack').hidden = true; // the notice has its own link
  byId('accountPageOut').hidden = false;
}

function showUser() {
  const name = (user.name || '').trim();
  byId('accountPageName').textContent = name;
  byId('accountPageName').hidden = !name || name === user.email;
  byId('accountPageEmail').textContent = user.email || '';
  const picture = page.querySelector('.account-picture');
  const initial = page.querySelector('.account-initial');
  initial.textContent = (name || user.email || '·').charAt(0);
  if (user.image) {
    picture.onload = () => { picture.hidden = false; initial.hidden = true; };
    picture.src = user.image;
  }
}

function showStats(stats) {
  const format = new Intl.NumberFormat(page.dataset.lang);
  page.querySelectorAll('[data-stat]').forEach((node) => { node.textContent = format.format(stats[node.dataset.stat]); });
  page.querySelector('.account-stats').removeAttribute('aria-busy');
}

async function load() {
  // Each part shows up on its own: one failing does not hide the other.
  const results = await Promise.allSettled([
    currentUser().then((me) => {
      if (!me) return showSignedOut();
      user = me.user;
      showUser();
    }),
    accountStats().then((stats) => (stats ? showStats(stats) : showSignedOut())),
  ]);
  byId('accountPageError').hidden = !results.some((one) => one.status === 'rejected');
}

const dialog = byId('accountDeleteDialog');
const confirm = byId('accountDeleteConfirm');
const cancel = byId('accountDeleteCancel');
let deleting = false;

byId('accountDelete').addEventListener('click', () => {
  byId('accountDeleteError').hidden = true;
  dialog.showModal();
});
cancel.addEventListener('click', () => dialog.close());
dialog.addEventListener('click', (event) => { if (event.target === dialog && !deleting) dialog.close(); });
dialog.addEventListener('cancel', (event) => { if (deleting) event.preventDefault(); });
confirm.addEventListener('click', async () => {
  deleting = confirm.disabled = cancel.disabled = true;
  byId('accountDeleteError').hidden = true;
  try {
    await deleteAccount();
  } catch (error) {
    if (error.status === 401) { // the session had already ended: nothing was deleted
      clearSessionCookie();
      dialog.close();
      showSignedOut();
      return;
    }
    byId('accountDeleteError').hidden = false;
    deleting = confirm.disabled = cancel.disabled = false;
    return;
  }
  let id = user && user.id;
  try { id = id || localStorage.getItem(ACCOUNT_KEY); } catch (e) { /* storage unavailable */ }
  await forgetAccount(id).catch(() => {});
  location.replace(home);
});

if (hasSessionCookie()) load();
else showSignedOut();
