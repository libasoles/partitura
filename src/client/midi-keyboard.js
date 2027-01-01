// Writing with a MIDI keyboard (Web MIDI). It is step entry, not a recording: only how long each key is held counts, never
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
  let wanted = false;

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
    const inputs = wanted ? [...access.inputs.values()].filter((input) => input.state === 'connected' && !/^midi through/i.test(input.name || '')) : [];
    access.inputs.forEach((input) => { input.onmidimessage = inputs.includes(input) ? onMessage : null; });
    onDevices(inputs.map((input) => input.name || 'MIDI'));
  }

  async function start() {
    wanted = true;
    try {
      access ||= await navigator.requestMIDIAccess();
    } catch (error) {
      wanted = false;
      return false;
    }
    access.onstatechange = () => { keys.clear(); refresh(); };
    refresh();
    return wanted;
  }

  return {
    supported: typeof navigator.requestMIDIAccess === 'function',
    get running() { return wanted; },
    start,
    async startIfAllowed() {
      try {
        const { state } = await navigator.permissions.query({ name: 'midi' });
        return state === 'granted' && start();
      } catch (error) { return false; }
    },
    stop() {
      wanted = false;
      keys.clear();
      if (access) refresh();
    },
  };
}
