// Shared browser entry. The host owns markup, styling, controls and defaults.
import './globals.js';
import { createScoreModel } from './score-model.js';
import { initStorage } from './storage.js';
import start from './score-editor.js';
import { isPro } from './pro.js';

// Options: `settings` mounts Ajustes; `tools` ({ playback: true, intervals: false, ... }) chooses which optional tools the
// host offers, with or without Ajustes (see tool-state.js and docs/shared-editor.md).
export async function startEditor({ defaultClef = 'treble', saveDelay = 300, ...options } = {}) {
  // The grand staff comes with the settings (instrument choice): a host that leaves them off keeps one staff.
  window.ScoreModel = createScoreModel({ defaultClef, grandStaff: Boolean(options.settings), choir: Boolean(options.settings), maxParts: options.maxParts ?? (isPro() ? 4 : 2) });
  // A signed-in session already put the cloud store in place (account-start.js); every other host saves locally.
  if (!window.ScoreStore?.remote) await initStorage({ saveDelay });
  if ((window.ScoreStore.stored && !options.initialDemo) || options.handoff) document.getElementById('scoreStage')?.classList.add('is-loading');
  // Letra y biblioteca de patrones son Pro: solo con sesión (pro.js).
  start({ ...options, lyrics: Boolean(options.lyrics) && isPro(), patterns: Boolean(options.patterns) && isPro() });
}
