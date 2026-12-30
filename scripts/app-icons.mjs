// Icons of the installable phone app (public/app-192.png, app-512.png), from favicon.svg: black on white, with the logo
// inside the safe zone of Android's maskable icons. Run it after changing the logo: node scripts/app-icons.mjs
import { readFileSync } from 'node:fs';
import sharp from 'sharp';

const file = (name) => new URL(`../public/${name}`, import.meta.url);
const svg = readFileSync(file('favicon.svg'), 'utf8').replace(/@media[^{]*\{[\s\S]*?\}\s*\}/, '');
for (const size of [192, 512]) {
  const inner = Math.round(size * 0.62);
  const logo = await sharp(Buffer.from(svg), { density: 300 }).resize(inner, inner).png().toBuffer();
  await sharp({ create: { width: size, height: size, channels: 3, background: '#fff' } }).composite([{ input: logo }]).png().toFile(file(`app-${size}.png`).pathname);
}
