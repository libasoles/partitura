// Writing with a MIDI keyboard (Web MIDI): new notes, or the harmony of the ones already there (`harmonize`). It is step entry, not a recording: only how long each key is held counts, never
// the silences between keys. The top half is pure (tests); `createMidiKeyboard` talks to the browser.
import { measurePitches } from './score-notes.js';

// What a held key can become, in model divisions (24 per quarter). Only quarters and halves get a dotted version: shorter
// ones would be too close to each other to choose by feel.
const HELD = [6, 12, 24, 36, 48, 72, 96];
// Every single figure, longest first, to cut a duration at the barline.
const FIGURES = [[96, 'w'], [72, 'h', true], [48, 'h'], [36, 'q', true], [24, 'q'], [18, 'e', true], [12, 'e'], [6, 's']];
const ACC_NAMES = { '-2': 'bb', '-1': 'b', 0: 'n', 1: '#', 2: '##' };
const SEMITONES = [0, 2, 4, 5, 7, 9, 11];
const FIFTHS_STEPS = [3, 0, 4, 1, 5, 2, 6]; // F C G D A E B as scale steps
const CHORD_MS = 60; // keys pressed this close together are one chord

// The figure closest (in proportion) to a key held `ms`, at `tempo` quarters per minute.
export function heldSize(ms, tempo = 120) {
  const size = Math.max(1, ms * tempo / 60000 * 24);
  const off = (one) => Math.abs(Math.log(size / one));
  return HELD.reduce((best, one) => (off(one) < off(best) ? one : best));
}

// Scale step and alteration of a midi pitch in a key: the usual chromatic scale around its tonic (in C: Eb Bb F … F# C# G#).
export function spellMidi(midi, fifths = 0) {
  let place = (7 * midi) % 12; // on the circle of fifths, C = 0
  while (place < fifths - 3) place += 12;
  while (place > fifths + 8) place -= 12;
  const step = FIFTHS_STEPS[(((place + 1) % 7) + 7) % 7];
  const alter = Math.floor((place + 1) / 7);
  return { n: 7 * Math.round((midi - alter - SEMITONES[step]) / 12) + step, alter };
}

/* Writes `midis` (one note, or a chord in a single voice) after what measure `mi` of `staff` already has; if that measure is
   full, in the next one with room. What does not fit before the barline goes on, tied, in the next measure when that one is
   empty; otherwise it is cut. Returns the refs of the new notes, or null (and changes nothing) if a pitch is out of range. */
export function writeHeld(M, score, { mi, staff = 0, midis, size }) {
  const pitches = [...new Set(midis)].sort((a, b) => a - b);
  if (!pitches.length || pitches.some((midi) => { const { n } = spellMidi(midi, M.keyAt(score, mi)); return n < M.LOWEST || n > M.HIGHEST; })) return null;
  const measureAt = (index) => {
    while (M.measures(score).length <= index) score.rows.push(M.emptyRow());
    return M.measures(score, staff)[index];
  };
  const startOf = (index) => Math.ceil(M.measureLength(measureAt(index)) / M.GRID) * M.GRID;
  while (M.capacity(score, mi) - startOf(mi) < M.GRID) mi += 1;

  const written = [];
  let at = startOf(mi);
  let previous = null; // the piece the next one is tied to
  for (let left = size; left >= M.GRID;) {
    const room = M.capacity(score, mi) - at;
    const figure = FIGURES.find(([length]) => length <= Math.min(left, room));
    if (!figure) {
      if (measureAt(mi + 1).length) break;
      mi += 1;
      at = 0;
      continue;
    }
    const [length, d, dot] = figure;
    const measure = measureAt(mi);
    const used = new Set();
    const events = pitches.map((midi) => {
      let { n, alter } = spellMidi(midi, M.keyAt(score, mi));
      // C and C# in one chord cannot share a line: the second one goes on the next step (Db).
      if (used.has(n) && alter > 0) {
        n += 1;
        alter = midi - 12 * Math.floor(n / 7) - SEMITONES[n % 7];
      }
      used.add(n);
      return { midi, alter, ev: { d, n, ...(dot ? { dot: true } : {}) } };
    });
    // A chord is one voice by decision of whoever played it; a single note follows the nearest line, and its tied pieces stay on it.
    const voice = previous?.mi === mi ? previous.events[0].ev.v : events.length > 1 ? 1 : undefined;
    if (voice) events.forEach(({ ev }) => { ev.v = voice; });
    M.insertMany(measure, events.map(({ ev }) => [ev, at]), M.capacity(score, mi));
    events.forEach(({ ev, midi, alter }) => {
      if (measurePitches(score, M, measure, mi)[measure.indexOf(ev)].midi !== midi) ev.acc = ACC_NAMES[alter];
    });
    previous?.events.forEach(({ ev }) => { ev.tie = true; });
    previous = { mi, events };
    written.push(previous);
    at += length;
    left -= length;
  }
  return written.flatMap((piece) => piece.events.map(({ ev }) => M.refOf(staff, piece.mi, measureAt(piece.mi).indexOf(ev))));
}

const midiOf = ({ n, alter }) => 12 * Math.floor(n / 7) + SEMITONES[n % 7] + alter;

// The next note of `voice` after time `at` of measure `mi` that has nothing in voice `beside` while it sounds; null at the end.
function nextAlone(M, score, staff, mi, at, voice, beside) {
  const lanes = M.measures(score, staff);
  for (let index = mi; index < lanes.length; index += 1) {
    const voices = M.voices(lanes[index]);
    const group = voices[voice - 1]?.groups.find((g) => !g.rest && (index > mi || g.at > at) &&
      !voices[beside - 1]?.groups.some((other) => other.at < g.at + g.size && g.at < other.at + other.size));
    if (group) return M.refOf(staff, index, group.indices.reduce((top, i) => (lanes[index][i].n > lanes[index][top].n ? i : top)));
  }
  return null;
}

/* Harmonizes the note at `ref`: writes `midis` at the same time and with the same figure (the whole tie, if it is tied), in
   another voice: `voice` while it is free there, otherwise the first free one after the note's own. Nothing else changes its
   pitch or its time. Returns { refs, voice, next }, where `next` is the following note of the same line with nothing yet in
   that voice; or { error: 'range' | 'duplicate' | 'full' }, without touching the score. */
export function harmonize(M, score, ref, midis, voice = null) {
  const staff = M.staffOf(ref);
  const lanes = M.measures(score, staff);
  const ties = M.links(score).filter((link) => link.type === 'tie');
  const chain = [ref];
  for (let link; (link = ties.find(({ from }) => M.sameRef(from, chain[chain.length - 1])));) chain.push(link.to);

  const pitches = [...new Set(midis)].sort((a, b) => a - b);
  const spans = chain.map(({ mi, i }) => {
    const measure = lanes[mi];
    const at = M.onsets(measure)[i];
    const sounding = measurePitches(score, M, measure, mi);
    const column = measure.filter((ev, k) => !ev.rest && M.onsets(measure)[k] === at);
    // Two notes of the column cannot share a line with different accidentals: the new one takes the neighbour step.
    const used = new Set(column.map((ev) => ev.n));
    const spelled = pitches.map((midi) => {
      let pitch = spellMidi(midi, M.keyAt(score, mi));
      if (used.has(pitch.n)) {
        const n = pitch.n + (pitch.alter > 0 ? 1 : -1);
        const other = { n, alter: midi - midiOf({ n, alter: 0 }) };
        if (!used.has(n) && Math.abs(other.alter) <= 1) pitch = other;
      }
      used.add(pitch.n);
      return { midi, ...pitch };
    });
    return { mi, measure, source: measure[i], at, spelled, same: column.some((ev) => pitches.includes(sounding[measure.indexOf(ev)].midi)) };
  });
  if (!pitches.length || spans.some(({ spelled }) => spelled.some(({ n }) => n < M.LOWEST || n > M.HIGHEST))) return { error: 'range' };
  if (spans.some(({ same }) => same)) return { error: 'duplicate' };

  const laneOf = (measure, ev) => M.voices(measure).findIndex((lane) => lane.groups.some((g) => g.indices.includes(measure.indexOf(ev)))) + 1;
  const own = laneOf(spans[0].measure, spans[0].source);
  const isFree = (one) => spans.every(({ measure, source, at }) => laneOf(measure, source) !== one &&
    !M.voices(measure)[one - 1]?.groups.some((g) => g.at < at + M.length(source) && at < g.at + g.size));
  let target = voice && isFree(voice) ? voice : own + 1;
  while (target <= M.MAX_VOICE && !isFree(target)) target += 1;
  if (target > M.MAX_VOICE) return { error: 'full' };

  const written = spans.map(({ mi, measure, source, at, spelled }, k) => {
    M.settle(measure);
    M.settleVoices(measure);
    const sounding = measurePitches(score, M, measure, mi); // again: a tie may have written in this measure already
    const wanted = new Map(measure.map((ev, i) => [ev, sounding[i]]));
    const figure = { d: source.d, v: target };
    if (source.dot) figure.dot = source.dot;
    if (source.tp) {
      // The same tuplet in the new voice: with the notes of it already harmonized, or a new group.
      const mates = measure.filter((ev) => ev.tp === source.tp).map((ev) => ev.at);
      figure.tp = measure.find((ev) => ev.v === target && ev.tp && mates.includes(ev.at))?.tp ?? Math.max(...measure.map((ev) => ev.tp || 0)) + 1;
      if (source.tn) figure.tn = source.tn;
    }
    if (k < spans.length - 1) figure.tie = true;
    const events = spelled.map(({ midi, n, alter }) => {
      const ev = { ...figure, n };
      wanted.set(ev, { midi, alter });
      return ev;
    });
    M.insertMany(measure, events.map((ev) => [ev, at]));
    // An accidental of the new notes must not change the ones after it in the measure.
    measure.map((_, i) => i).sort((a, b) => measure[a].at - measure[b].at).forEach((i) => {
      const pitch = wanted.get(measure[i]);
      if (pitch && measurePitches(score, M, measure, mi)[i].midi !== pitch.midi) measure[i].acc = ACC_NAMES[pitch.alter];
    });
    return { mi, measure, events };
  });
  const last = spans[spans.length - 1];
  return {
    refs: written.flatMap(({ mi, measure, events }) => events.map((ev) => M.refOf(staff, mi, measure.indexOf(ev)))),
    voice: target,
    next: nextAlone(M, score, staff, last.mi, last.at, own, target),
  };
}

// Groups key presses: keys pressed together are a chord, which lasts as long as its longest key. A chord is delivered once
// it and every earlier one are released, so notes played legato keep the order in which they were pressed.
export function createKeyPresses(onNotes) {
  let chords = [];
  const held = new Map(); // midi -> its chord
  const up = (midi, time) => {
    const chord = held.get(midi);
    if (!chord) return;
    held.delete(midi);
    chord.down -= 1;
    chord.end = time;
    while (chords.length && !chords[0].down) {
      const { midis, start, end } = chords.shift();
      onNotes(midis, end - start);
    }
  };
  return {
    up,
    down(midi, time) {
      up(midi, time); // a lost note-off
      let chord = chords[chords.length - 1];
      if (!chord || time - chord.start > CHORD_MS) {
        chord = { midis: [], start: time, end: time, down: 0 };
        chords.push(chord);
      }
      chord.midis.push(midi);
      chord.down += 1;
      held.set(midi, chord);
    },
    clear() { chords = []; held.clear(); },
  };
}

/* `start()` asks for MIDI access (the browser may show its permission dialog) and resolves to whether it was given;
   `startIfAllowed()` never shows the dialog. `onDevices(names)` tells the connected keyboards on every change;
   `accepts()` is asked at each key press. */
export function createMidiKeyboard({ accepts, onDevices, onPress, onNotes }) {
  const keys = createKeyPresses(onNotes);
  let access = null;

  function onMessage({ data, timeStamp }) {
    const [status, midi, velocity] = data;
    const kind = status & 0xf0;
    if ((status & 0x0f) === 9) return; // percussion channel: pads, not pitches
    if (kind === 0x90 && velocity > 0) {
      if (!accepts()) return;
      keys.down(midi, timeStamp);
      onPress(midi);
    } else if (kind === 0x80 || kind === 0x90) keys.up(midi, timeStamp);
  }

  function refresh() {
    // "Midi Through" is a port Linux always has, with no keyboard behind it.
    const inputs = [...access.inputs.values()].filter((input) => input.state === 'connected' && !/^midi through/i.test(input.name || ''));
    access.inputs.forEach((input) => { input.onmidimessage = inputs.includes(input) ? onMessage : null; });
    onDevices(inputs.map((input) => input.name || 'MIDI'));
  }

  async function start() {
    try {
      access ||= await navigator.requestMIDIAccess();
    } catch (error) {
      return false;
    }
    access.onstatechange = () => { keys.clear(); refresh(); };
    refresh();
    return true;
  }

  return {
    supported: typeof navigator.requestMIDIAccess === 'function',
    start,
    async startIfAllowed() {
      try {
        const { state } = await navigator.permissions.query({ name: 'midi' });
        return state === 'granted' && start();
      } catch (error) { return false; }
    },
  };
}
