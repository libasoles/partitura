import { ARCHIVE_CHOIRS } from './choir-sounds.js';
import { readSoundFont } from './soundfont.js';
import { expandRepeats, soundingNotes } from './score-notes.js';

// Per-sound envelope: `attack` fades in, `release` rings past the note's end so consecutive notes overlap (legato).
const PLUCKED = { volume: 2, attack: 0.005, release: 0.03, within: true };
const CHOIR = {
  guitar: { ...PLUCKED, file: 'guitar' },
  piano: { ...PLUCKED, file: 'piano' },
  ah: { file: 'choir-ah', volume: 2, attack: 0.09, release: 0.14 },
  oh: { file: 'choir-oh', volume: 2, attack: 0.09, release: 0.14 },
  // Chorale: the Voice Oohs render Klang plays (a different, quieter mix than `oh`, so it gets more gain).
  chorale: { file: 'choir-chorale', volume: 4, attack: 0.09, release: 0.14 },
  // Uh keeps the saved `mm` ID and uses a closed-mouth hum from the Oh samples.
  mm: { file: 'choir-oh', volume: 2, attack: 0.1, release: 0.16, tone: 550 },
  'zj-phil-s-voice-solo': { file: 'zj-phil-s-voice-solo', volume: 0.5, attack: 0.09, release: 0.14 },
};

// This module and the instrument samples are requested only by the play gesture.
export function createPlayer(context, vendorUrl, onEnded) {
  const instruments = new Map();
  const buffers = new Map();
  const sources = new Set();
  const output = context.createGain();
  output.gain.value = 0.35;
  output.connect(context.destination);
  let timer, position = 0, origin = 0, playing = false;

  async function load(instrument, midi) {
    if (!instruments.has(instrument)) {
      const archive = ARCHIVE_CHOIRS.find(({ id }) => id === instrument);
      const request = fetch(vendorUrl(archive ? `audio/zanderjaz-v1/${archive.file}` : `audio/fluid-r3-v1/${instrument}.json`))
        .then((response) => {
          if (!response.ok) throw new Error('Sound download failed');
          return archive ? response.arrayBuffer().then((bytes) => readSoundFont(bytes, context, archive.preset)) : response.json();
        }).catch((error) => { instruments.delete(instrument); throw error; });
      instruments.set(instrument, request);
    }
    const key = `${instrument}:${midi}`;
    if (!buffers.has(key)) {
      const request = (async () => {
        const samples = await instruments.get(instrument);
        if (samples.sample) return samples.sample(midi);
        const name = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'][midi % 12] + (Math.floor(midi / 12) - 1);
        const data = samples[name];
        if (!data) throw new Error(`Missing sample: ${name}`);
        const bytes = Uint8Array.from(atob(data.split(',')[1]), (c) => c.charCodeAt(0));
        return context.decodeAudioData(bytes.buffer);
      })().catch((error) => { buffers.delete(key); throw error; });
      buffers.set(key, request);
    }
    return buffers.get(key);
  }

  async function loadSamples(score, M, notes) {
    const kind = M.instrumentOf(score);
    const shape = kind === 'voices' ? (CHOIR[M.soundOf(score)] || { file: M.soundOf(score), attack: 0.09, release: 0.14 }) : PLUCKED;
    const instrument = { guitar: 'guitar', voices: shape.file }[kind] || 'piano';
    const samples = new Map(await Promise.all([...new Set(notes.map((note) => note.midi))].map(async (midi) => {
      // The soundfont covers A0–C8. Transpose the nearest boundary sample for other pitches.
      const sample = Math.max(21, Math.min(108, midi));
      const loaded = await load(instrument, sample);
      return [midi, Array.isArray(loaded) ? loaded.map((layer) => ({ ...layer, rate: layer.rate * 2 ** ((midi - sample) / 12) })) : [{ buffer: loaded, rate: 2 ** ((midi - sample) / 12) }]];
    })));
    return { samples, shape };
  }

  function silence() {
    clearTimeout(timer);
    for (const source of sources) source.stop();
    sources.clear();
    playing = false;
  }

  // Schedule every note that has not ended by `position` (seconds), with `origin` the context time of second 0.
  function sound(notes, samples, shape, origin, position) {
    for (const note of notes) {
      if (note.end <= position) continue;
      for (const sample of samples.get(note.midi)) {
        let offset = Math.max(0, position - note.start) * sample.rate;
        if (sample.loop && offset >= sample.loopEnd) offset = sample.loopStart + (offset - sample.loopStart) % (sample.loopEnd - sample.loopStart);
        if (offset >= sample.buffer.duration) continue;
        const source = context.createBufferSource();
        const gain = context.createGain();
        source.buffer = sample.buffer;
        if (sample.loop) { source.loop = true; source.loopStart = sample.loopStart; source.loopEnd = sample.loopEnd; }
        source.playbackRate.value = sample.rate;
        const start = origin + Math.max(position, note.start);
        const end = origin + note.end;
        const attack = Math.min(shape.attack, (end - start) / 2);
        // Plucked sounds fade inside the note; the choir holds it and lets the release ring into the next.
        const fadeStart = shape.within ? Math.max(start + attack, end - shape.release) : end;
        const fadeEnd = shape.within ? end : end + shape.release;
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime((sample.volume ?? 1) * (shape.volume ?? 1), start + attack);
        gain.gain.setValueAtTime((sample.volume ?? 1) * (shape.volume ?? 1), fadeStart);
        gain.gain.linearRampToValueAtTime(0, fadeEnd);
        let filter;
        if (shape.tone || sample.tone) {
          filter = context.createBiquadFilter();
          filter.type = 'lowpass';
          filter.frequency.setValueAtTime(shape.tone || sample.tone, start);
          source.connect(filter);
          filter.connect(gain);
        } else source.connect(gain);
        let pan;
        if (sample.pan) {
          pan = context.createStereoPanner();
          pan.pan.value = sample.pan;
          gain.connect(pan); pan.connect(output);
        } else gain.connect(output);
        source.start(start, offset);
        source.stop(fadeEnd + 0.01);
        sources.add(source);
        source.onended = () => { sources.delete(source); source.disconnect(); filter?.disconnect(); pan?.disconnect(); gain.disconnect(); };
      }
    }
}

  return {
    get position() { return playing ? Math.max(position, context.currentTime - origin) : position; },
    // `only` ("staff:mi:i") plays just those figures, once and without repeats, from the first to the last of them.
    async prepare(score, M, selectedVoices, voiceCount = 4, only = null) {
      const seconds = 60 / (score.tempo || 120) / M.DIVISIONS;
      // The editor reserves blank rows for writing; finish at the last written measure, following repeats and jumps.
      const slots = only ? null : M.playSlots(score);
      const sounding = soundingNotes(score, M, only ? null : selectedVoices, voiceCount, only);
      const notes = (only ? sounding : expandRepeats(score, M, sounding, slots)).map((note) => ({ ...note, start: note.start * seconds, end: note.end * seconds }));
      const { samples, shape } = await loadSamples(score, M, notes);
      // Un compás excedido (se permite) llega más allá de su capacidad: el reloj no debe cortar lo que sobra.
      const written = (slots?.at(-1)?.end ?? 0) * seconds;
      const duration = notes.reduce((end, note) => Math.max(end, note.end), written);
      const start = only && notes.length ? Math.min(...notes.map((note) => note.start)) : 0;
      return { notes, samples, duration, shape, slots, start };
    },
    play(track, from) {
      const { notes, samples, duration, shape } = track;
      silence();
      if (from !== undefined) position = Math.max(0, Math.min(duration, from));
      if (!notes.length) { position = 0; onEnded(); return; }
      origin = context.currentTime + 0.03 - position;
      playing = true;
      sound(notes, samples, shape, origin, position);
      // `track.loop`: al terminar vuelve a empezar desde el principio de lo elegido, hasta que se pause o detenga.
      timer = setTimeout(() => {
        if (track.loop) { this.play(track, track.start ?? 0); return; }
        silence(); position = 0; onEnded();
      }, Math.max(0, origin + duration - context.currentTime) * 1000);
    },
    // Download and decode the samples the score needs, without playing: the sound is ready before the first play.
    async preload(score, M, voiceCount = 4) {
      const notes = soundingNotes(score, M, null, voiceCount, null);
      await loadSamples(score, M, notes);
    },
    // A short audition of one pitch, or of several ({ midi, start, end } in seconds); it never touches the running schedule.
    async preview(score, M, midi, seconds, current = () => true) {
      const notes = Array.isArray(midi) ? midi : [{ midi, start: 0, end: seconds }];
      const { samples, shape } = await loadSamples(score, M, notes);
      if (current()) sound(notes, samples, shape, context.currentTime + 0.02, 0);
    },
    // Replace the schedule without changing whether playback is running or paused.
    replace(track, from) {
      if (playing) this.play(track, from);
      else position = Math.max(0, Math.min(track.duration, from));
    },
    pause() {
      if (playing) position = Math.max(position, context.currentTime - origin);
      silence();
    },
    stop() { silence(); position = 0; },
  };
}
