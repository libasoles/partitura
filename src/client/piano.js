/* piano.js — Teclado en SVG con las teclas de unas notas marcadas. Sin dependencias: dibuja solo el rango necesario
   (de do a si, alrededor de las notas) y se carga con el popup de informacion. */

const SVG_NS = 'http://www.w3.org/2000/svg';
const WHITE_WIDTH = 16;
const WHITE_HEIGHT = 64;
const BLACK_WIDTH = 10;
const BLACK_HEIGHT = 40;
const WHITE_STEPS = [0, 2, 4, 5, 7, 9, 11]; // semitonos de do re mi fa sol la si
const BLACK_AFTER = { 0: 1, 1: 3, 3: 6, 4: 8, 5: 10 }; // indice de tecla blanca -> semitono de la negra que le sigue
const MIN_OCTAVES = 2;

function node(name, attributes) {
  const element = document.createElementNS(SVG_NS, name);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
  return element;
}

// `midis`: alturas MIDI (60 = do central). Devuelve el <svg>; las teclas que suenan llevan `is-pressed`.
export function drawPiano(midis, label) {
  const pressed = new Set(midis);
  const lowOctave = Math.floor(Math.min(...midis) / 12);
  const highOctave = Math.floor(Math.max(...midis) / 12);
  // Al menos dos octavas, centradas en las notas, para que el teclado no cambie de escala por una nota suelta.
  const spare = Math.max(0, MIN_OCTAVES - (highOctave - lowOctave + 1));
  const first = lowOctave - Math.floor(spare / 2);
  const octaves = highOctave - lowOctave + 1 + spare;
  const width = octaves * 7 * WHITE_WIDTH;
  const svg = node('svg', { class: 'piano', viewBox: `0 0 ${width} ${WHITE_HEIGHT + 2}`, width, height: WHITE_HEIGHT + 2, role: 'img', 'aria-label': label });
  const keyClass = (kind, midi) => `piano__key piano__key--${kind}${pressed.has(midi) ? ' is-pressed' : ''}`;
  for (let o = 0; o < octaves; o += 1) {
    const base = (first + o) * 12;
    WHITE_STEPS.forEach((semitone, k) => {
      svg.append(node('rect', { class: keyClass('white', base + semitone), x: (o * 7 + k) * WHITE_WIDTH + 1, y: 1, width: WHITE_WIDTH, height: WHITE_HEIGHT }));
    });
  }
  for (let o = 0; o < octaves; o += 1) {
    const base = (first + o) * 12;
    Object.entries(BLACK_AFTER).forEach(([k, semitone]) => {
      svg.append(node('rect', { class: keyClass('black', base + semitone), x: (o * 7 + Number(k) + 1) * WHITE_WIDTH + 1 - BLACK_WIDTH / 2, y: 1, width: BLACK_WIDTH, height: BLACK_HEIGHT }));
    });
  }
  return svg;
}
