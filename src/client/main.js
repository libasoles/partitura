import { PHONE_QUERY } from './phone.js';
import { dropProParam, hasSessionCookie } from './pro.js';

// Old `?pro` / `#pro` links lose the mark before anything reads the URL (handoff fragment included).
dropProParam();

// Accounts: `pa=1` is the readable cookie that comes with a session, and a session is what makes a user Pro (pro.js).
// Without it (every anonymous visit) only the sign-in button is loaded and the API is never called. `?auth=1` / `?auth=error&error=…` mark the landing of a sign-in
// (account-ui.js); they are read once and taken out of the address.
const signedIn = hasSessionCookie();
const landing = new URL(location.href);
const authResult = landing.searchParams.get('auth');
const authError = landing.searchParams.get('error');
if (authResult) {
  landing.searchParams.delete('auth');
  landing.searchParams.delete('error');
  window.history.replaceState(window.history.state, '', landing.href);
}
// Another tab signed in or out: this one reloads when it is shown again, so it never mixes the local and cloud stores.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && hasSessionCookie() !== signedIn) location.reload();
});

// Below this width the page shows the "desktop only" screen (see mobile-gate.css) and there is no editor, so none of
// its code, IndexedDB read or Verovio is fetched: this file is all a phone downloads. If the window is later widened
// past it, the editor starts then.
const desktop = window.matchMedia('(min-width: 900px)');

let siteActions;
let starting;
let account;

const bindActions = (bindSiteActions) => (actions) => { bindSiteActions(actions); siteActions = actions; };
const mountAccountOnce = () => (account = account || import('./account-ui.js').then(({ mountAccount }) => mountAccount({ authResult, authError })));

async function start() {
  import('./tooltip-bounds.js');
  if (desktop.matches || signedIn || authResult) mountAccountOnce(); // a phone has its own sign-in button
  if (signedIn) {
    // The session check, the sign-up upload and the cloud read come before the editor: the spinner covers them (the
    // editor takes it off once Verovio draws).
    document.getElementById('scoreStage')?.classList.add('is-loading');
    try {
      await (await import('./account-start.js')).connectAccount({ fromSignIn: authResult === '1' });
    } catch (error) {
      console.error(error); // the editor still starts (local store) rather than not at all
    }
  }
  const { startEditor } = await import('./runtime.js');
  const { bindSiteActions } = await import('./site-actions.js');
  const { readUrlDefaults } = await import('./url-defaults.js');
  const demo = document.getElementById('editor')?.dataset.demoId;
  const urlDefaults = readUrlDefaults(demo ? '?tools=voices,play,intervals&sound=uh' : new URLSearchParams(location.search).has('score') ? '' : location.search);
  const initialDemo = document.getElementById('demoScore');
  // A phone only reads and plays the demo: a tap moves the play position and never edits.
  if (initialDemo && !desktop.matches) {
    const stage = document.getElementById('scoreStage');
    stage.inert = true;
    desktop.addEventListener('change', () => { stage.inert = !desktop.matches; });
  }
  const handoff = await readHandoff();
  // Only the scores of an account can be shared; the editor shows the button (ScoreStore.remote) when one is open.
  if (window.ScoreStore?.remote) (await import('./share-ui.js')).mountShare();
  await startEditor({ bindActions: bindActions(bindSiteActions), settings: true, chords: true, lyrics: true, patterns: true, urlDefaults, initialDemo: initialDemo ? JSON.parse(initialDemo.textContent) : undefined, handoff });
}

// A score sent by guitar-chords in the fragment (`#import=…`, see score-handoff.js). The fragment is cleared before the
// editor starts, so a reload does not import it again.
async function readHandoff() {
  if (!/(^#|&)import=/.test(location.hash)) return undefined;
  const { decodeHandoff, fragmentWithoutHandoff } = await import('./score-handoff.js');
  const handoff = await decodeHandoff(location.hash);
  const rest = fragmentWithoutHandoff(location.hash);
  window.history.replaceState(window.history.state, '', location.pathname + location.search + (rest ? '#' + rest : ''));
  try { if (handoff && window.gtag) window.gtag('event', 'score_handoff_import', { source: new URLSearchParams(location.search).get('utm_source') || 'unknown', cut: handoff.cut }); } catch (e) {}
  return handoff || undefined;
}

// A signed-in phone gets its own page (phone-account.js): the list of the account's scores, to read and play. Never the
// editor, so nothing is migrated, edited or saved from here.
const phone = window.matchMedia(PHONE_QUERY);
if (document.getElementById('sharedScore')) {
  // A shared link (SharedScorePage.astro): one score to read and play, whoever opens it and at any width.
  if (signedIn) mountAccountOnce();
  starting = import('./shared-score.js').then(({ openSharedScore }) => openSharedScore({ bindActions }));
} else if (signedIn && phone.matches && document.getElementById('mobileLibrary')) {
  import('./tooltip-bounds.js');
  mountAccountOnce();
  starting = import('./phone-account.js').then(({ openPhoneAccount }) => openPhoneAccount({ bindActions, fromSignIn: authResult === '1' }));
  // A tablet turned past the phone sizes gets the editor.
  phone.addEventListener('change', (event) => !event.matches && location.reload());
} else {
  if (desktop.matches) start();
  else desktop.addEventListener('change', (event) => event.matches && start(), { once: true });
  // Sign-in only (MobileGate): the account code is fetched on the tap, or to report a failed sign-in.
  document.getElementById('mobileSignIn')?.addEventListener('click', async () => (await mountAccountOnce())?.openDialog());
  if (authResult === 'error' && !desktop.matches) mountAccountOnce();
}

// A phone shows the prerendered demo without the editor; its PDF button starts the editor (once) just to export.
const mobilePdf = document.getElementById('mobilePdf');
mobilePdf?.addEventListener('click', async () => {
  mobilePdf.disabled = true;
  try {
    starting = starting || start();
    await starting;
    await siteActions.ready;
    await siteActions.exportPdf(mobilePdf);
  } finally {
    mobilePdf.disabled = false;
  }
});

// Phone demos: a play/pause button under the score. It starts the editor (once) and drives its own play button.
const mobilePlay = document.getElementById('mobilePlay');
mobilePlay?.addEventListener('click', async () => {
  const label = mobilePlay.querySelector('span');
  const sync = (button) => {
    mobilePlay.setAttribute('aria-pressed', button.getAttribute('aria-pressed'));
    mobilePlay.disabled = button.disabled;
    label.textContent = button.getAttribute('aria-label');
  };
  const first = !mobilePlay.dataset.bound;
  if (first) {
    mobilePlay.dataset.bound = '1';
    mobilePlay.disabled = true;
    starting = starting || start();
    await starting;
    await siteActions.ready;
    const button = document.getElementById('scorePlayback');
    if (!button) return;
    new MutationObserver(() => sync(button)).observe(button, { attributes: true });
  }
  document.getElementById('scorePlayback')?.click();
});
