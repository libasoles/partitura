import type { Strings } from '../i18n';
import { renderShortcutDiagram, renderShortcuts, renderDot, renderTabEdit, renderTabMove } from './score-tutorial.js';
import { highlightTutorialKeys, highlightTutorialTerms } from './tutorial-keys.js';
import { tutorialIcon } from './tutorial-icons.js';
import { settingsItem } from './settings-items.js';
import * as demos from './demos.js';

/** The sidebar: every tutorial, grouped. The order here is the reading order of "previous" and "next". */
export const categories = [
  { id: 'basics', slugs: ['start', 'features', 'notes-rests', 'settings', 'playback', 'shortcuts', 'faq'] },
  { id: 'editing', slugs: ['accidentals', 'dots', 'select-move', 'copy', 'voices', 'patterns', 'tuplets', 'ties', 'lyrics'] },
  { id: 'structure', slugs: ['signatures', 'measures', 'delete-barline', 'repeats', 'dynamics'] },
  { id: 'guitar', slugs: ['tab-toggle', 'edit-tab', 'move-tab', 'chords', 'barre'] },
  { id: 'files', slugs: ['files', 'scores'] },
  { id: 'pro', slugs: ['transpose', 'staves', 'intervals', 'workspace'] },
] as const;

export type Category = (typeof categories)[number]['id'];
export const slugs = categories.flatMap((c) => c.slugs) as unknown as readonly Slug[];
export type Slug = (typeof categories)[number]['slugs'][number];

export function categoryOf(slug: Slug): Category {
  return categories.find((c) => (c.slugs as readonly string[]).includes(slug))!.id;
}

const items = (list: string[], tag: 'ul' | 'ol') => `<${tag} class="tutorial-list">${list.map((i) => `<li>${i}</li>`).join('')}</${tag}>`;

type Body = { steps: string[]; tip?: string };
type Demo = (s: Strings, aria: string) => string;

/** Tutorials whose animation is drawn by demos.js; the older ones keep their own renderers, and some (settings) have none. */
const animated: Partial<Record<Slug, Demo>> = {
  start: demos.place,
  'notes-rests': demos.notesRests,
  accidentals: demos.accidentals,
  'select-move': demos.selectMove,
  copy: demos.copy,
  tuplets: demos.tuplets,
  ties: demos.ties,
  signatures: demos.signatures,
  measures: demos.measures,
  repeats: demos.repeats,
  dynamics: demos.dynamics,
  'tab-toggle': demos.tabToggle,
  barre: demos.barre,
  files: demos.files,
  scores: demos.scores,
  transpose: demos.transpose,
  staves: demos.multiVoice,
  intervals: demos.intervals,
  workspace: demos.closeTab,
};

const demo = (draw: Demo, s: Strings, label: string) => `<div class="tutorial-demo">${draw(s, label.replace(/<[^>]*>|\{\{icon:[\w-]+\}\}/g, ''))}</div>`;

const figure = (slug: Slug, s: Strings) => (animated[slug] ? `<div class="tutorial-demo">${animated[slug]!(s, s.tutorials.items[slug][0])}</div>` : '');

const settingItem = (name: string): Demo => (s) => settingsItem(name, s);

/** Demos placed under a given step (1st = index 0) of a tutorial, drawn in order. */
const illustrations: Partial<Record<Slug, Record<number, Demo | Demo[]>>> = {
  'notes-rests': { 1: demos.dragFigure, 2: demos.prepend, 6: demos.fillRests },
  accidentals: { 2: demos.selectedAccidental, 3: demos.doubleDot },
  settings: {
    0: settingItem('open'), 1: settingItem('instrument'), 2: settingItem('tempo'), 3: settingItem('transpose'), 4: settingItem('tools'), 5: demos.grandStaff, 6: settingItem('playback'), 7: settingItem('library'),
  },
  playback: { 0: demos.playbackEnable, 1: demos.playbackSetup, 2: demos.playbackPlay, 4: demos.playbackVoices },
  files: { 1: demos.loadFile },
  copy: { 2: [demos.duplicateVoice, demos.adjustCopy] },
  voices: {
    0: demos.voicesSelect, 1: demos.duplicateVoice, 2: demos.adjustCopy, 3: [demos.thirdAbove, demos.thirdBelow],
    4: demos.undoDuplicate, 5: demos.voicesLegend, 7: demos.reassignVoice,
  },
  tuplets: { 1: demos.quintuplet, 2: demos.septuplet },
  ties: { 3: demos.tieDelete },
  measures: { 4: demos.measureDelete },
  'move-tab': { 0: (s) => renderTabMove(s), 2: demos.refinger },
  lyrics: { 0: demos.lyricTool, 1: demos.lyricType, 2: demos.lyricHyphen, 3: demos.lyricPaste, 4: demos.lyricTies, 6: demos.lyricMove, 8: demos.lyricMerge, 9: demos.lyricMergeThree },
  transpose: { 0: settingItem('transpose') },
  staves: { 0: settingItem('parts'), 1: demos.duplicateButtons, 2: demos.splitVoices, 3: demos.joinStaves },
  intervals: { 2: demos.chordNames },
  workspace: { 1: demos.duplicateScore, 5: demos.openFolder },
  chords: { 0: demos.chordTool, 1: demos.chordType, 2: demos.chordPopup, 4: demos.chordMove, 5: demos.chordDelete },
};

function guide(slug: Slug, s: Strings): string {
  const t = s.tutorials;
  const body = (t.bodies as Record<string, Body>)[slug];
  return (
    figure(slug, s) +
    `<h2 class="tutorial-h">${t.stepsHeading}</h2>` +
    `<ol class="tutorial-list">${body.steps.map((step, i) => {
      const draws = [illustrations[slug]?.[i] ?? []].flat();
      return `<li>${step}${draws.map((draw) => demo(draw, s, step)).join('')}</li>`;
    }).join('')}</ol>` +
    (body.tip ? `<p class="tutorial-tip"><strong>${t.tipLabel}:</strong> ${body.tip}</p>` + (slug === 'notes-rests' ? demo(demos.fullMeasure, s, body.tip) : '') : '')
  );
}

/** The HTML body of one tutorial, built from the same strings the editor catalog already carries. */
function rawTutorialBody(slug: Slug, s: Strings): string {
  switch (slug) {
    case 'start':
      return figure(slug, s) + `<h2 class="tutorial-h">${s.tutorials.stepsHeading}</h2>` + items(s.scoreHow, 'ol') + figure('signatures', s) +
        (s.tutorials.startTip ? `<p class="tutorial-tip">${s.tutorials.startTip}</p>` : '');
    case 'features': return items(s.scoreFeatures, 'ul');
    case 'shortcuts': {
      const sections = s.tutorials.shortcutSections;
      if (!sections) return renderShortcuts(s);
      const drawings = [null, null, demos.fillRests, null, demos.copy, demos.duplicateVoice, demos.adjustCopy, demos.keyboardTie];
      return sections.map((text, i) => `<p>${text}</p>` + (i === 0 ? renderShortcutDiagram(s) : '') +
        (drawings[i] ? demo(drawings[i]!, s, text) : '')).join('');
    }
    case 'dots': return `<p>${s.scoreDotBody}</p>${renderDot(s)}`;
    case 'delete-barline': return `<p>${s.scoreBarBody}</p>${demo(demos.barlineDelete, s, s.scoreBarBody)}`;
    case 'edit-tab': return `<p>${s.scoreTabEditBody}</p>${renderTabEdit(s)}`;
    case 'faq':
      return `<dl class="faq">${s.scoreFaq.map(([q, a]) => `<div><dt><h2>${q}</h2></dt><dd>${a}</dd></div>`).join('')}</dl>`;
    default: return guide(slug, s);
  }
}

/** `{{icon:name}}` in a string becomes the editor's icon for that tool, on the text line. */
const withIcons = (html: string) => html.replace(/\{\{icon:([\w-]+)\}\}/g, (_, name) => tutorialIcon(name));

export function tutorialBody(slug: Slug, s: Strings): string {
  return withIcons(highlightTutorialTerms(highlightTutorialKeys(rawTutorialBody(slug, s))));
}

/** Topically close tutorials, shown below each guide with descriptive anchor text (in addition to previous/next). */
export const related: Record<Slug, Slug[]> = {
  start: ['notes-rests', 'shortcuts', 'files'],
  features: ['start', 'settings', 'files'],
  'notes-rests': ['dots', 'accidentals', 'shortcuts'],
  accidentals: ['notes-rests', 'signatures', 'shortcuts'],
  shortcuts: ['notes-rests', 'accidentals', 'select-move'],
  dots: ['notes-rests', 'ties', 'tuplets'],
  settings: ['playback', 'voices', 'patterns'],
  playback: ['settings', 'voices', 'files'],
  'select-move': ['copy', 'measures', 'shortcuts'],
  copy: ['voices', 'patterns', 'select-move'],
  voices: ['copy', 'playback', 'settings'],
  patterns: ['copy', 'ties', 'settings'],
  tuplets: ['notes-rests', 'ties', 'dots'],
  ties: ['dots', 'tuplets', 'lyrics'],
  lyrics: ['ties', 'chords', 'copy'],
  signatures: ['measures', 'accidentals', 'repeats'],
  measures: ['signatures', 'delete-barline', 'copy'],
  'delete-barline': ['measures', 'repeats', 'signatures'],
  repeats: ['measures', 'dynamics', 'delete-barline'],
  dynamics: ['repeats', 'notes-rests', 'signatures'],
  'tab-toggle': ['settings', 'edit-tab', 'move-tab'],
  'edit-tab': ['move-tab', 'tab-toggle', 'chords'],
  'move-tab': ['edit-tab', 'tab-toggle', 'barre'],
  chords: ['tab-toggle', 'move-tab', 'barre'],
  barre: ['tab-toggle', 'move-tab', 'edit-tab'],
  files: ['scores', 'faq', 'start'],
  scores: ['files', 'faq', 'start'],
  faq: ['start', 'features', 'files'],
  transpose: ['settings', 'playback', 'staves'],
  staves: ['voices', 'transpose', 'intervals'],
  intervals: ['staves', 'voices', 'playback'],
  workspace: ['scores', 'files', 'staves'],
};
