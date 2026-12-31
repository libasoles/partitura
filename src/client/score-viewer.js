// One score to read and play, never to edit: a signed-in phone (phone-account.js) and a shared link (shared-score.js).
// The real editor draws and plays it, as on a published demo: a volatile document (never saved), its tools hidden
// (`html.phone-viewer`, mobile-library.css) and the stage inert, which score-editor.js takes as read only.
import { startEditor } from './runtime.js';

export async function viewScore({ id, score, user = null, bindActions }) {
  document.documentElement.classList.add('phone-viewer');
  window.ScoreStore = { remote: true, user, stored: null, save() {}, flush: () => Promise.resolve(), pending: () => 0, stop() {} };
  const stage = document.getElementById('scoreStage');
  stage.textContent = '';
  stage.classList.add('is-loading');
  for (const node of [stage, document.querySelector('.score-title'), document.querySelector('.score-author')]) node.inert = true;
  const { bindSiteActions } = await import('./site-actions.js');
  const { uid, updated, closed, folder, ...data } = score;
  data.tools = { ...data.tools, playback: true };
  await startEditor({ bindActions: bindActions(bindSiteActions), settings: true, chords: true, lyrics: true, maxParts: 4, initialDemo: { id, score: data } });
}
