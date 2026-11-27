// Generates the web app's brand assets, without any dependency:
//   web/public/logo.svg                    the wordmark (header only), copied as is from
//                                          docs/design/weok-design/brand/weok-logo-flat.svg
//   web/public/icon-dot-{180,192,512}.png  the app icon: a single ink dot on a cream square
//   web/public/favicon-{16,32,48}.png      the PNG fallbacks of web/public/favicon.svg
//                                          (a single ink circle, transparent around it)
// The app icon files carry "dot" in their names on purpose: iOS keeps a home-screen icon
// by its address, so a changed icon needs a new file name to be picked up.
import { deflateSync, crc32 } from 'node:zlib';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const source = path.join(root, 'docs', 'design', 'weok-design', 'brand', 'weok-logo-flat.svg');
const out = path.join(root, 'web', 'public');

const CREAM = [0xee, 0xeb, 0xe4];
const INK = [0x1a, 0x1a, 0x1a];
/** The dot's diameter as a share of the app icon's width (inside every platform's mask). */
const DOT = 0.5;
const SUPERSAMPLE = 4;
const numbers = (match) => match.slice(1).map(Number);

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** colorType 2 = RGB, 6 = RGBA; raw rows each start with a filter byte. */
function png(size, raw, colorType) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = colorType;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** The favicon: one circle, transparent around it. */
function favicon(size) {
  const file = readFileSync(path.join(out, 'favicon.svg'), 'utf8');
  const [box] = numbers(file.match(/viewBox="0 0 (\S+) \S+"/));
  const [cx, cy, r] = numbers(file.match(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/));
  const fill = file.match(/fill="#(..)(..)(..)"/).slice(1).map((hex) => parseInt(hex, 16));
  const n = size * SUPERSAMPLE;
  const raw = Buffer.alloc(size * (1 + size * 4));
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let inside = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const x = ((px * SUPERSAMPLE + sx + 0.5) / n) * box;
          const y = ((py * SUPERSAMPLE + sy + 0.5) / n) * box;
          if (Math.hypot(x - cx, y - cy) < r) inside++;
        }
      }
      const at = py * (1 + size * 4) + 1 + px * 4;
      raw[at] = fill[0];
      raw[at + 1] = fill[1];
      raw[at + 2] = fill[2];
      raw[at + 3] = Math.round((255 * inside) / (SUPERSAMPLE * SUPERSAMPLE));
    }
  }
  return png(size, raw, 6);
}

/** The app icon: one ink dot in the middle of a cream square (opaque, as iOS wants it). */
function icon(size) {
  const n = size * SUPERSAMPLE;
  const samples = SUPERSAMPLE * SUPERSAMPLE;
  const raw = Buffer.alloc(size * (1 + size * 3));
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let inside = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const x = (px * SUPERSAMPLE + sx + 0.5) / n - 0.5;
          const y = (py * SUPERSAMPLE + sy + 0.5) / n - 0.5;
          if (Math.hypot(x, y) < DOT / 2) inside++;
        }
      }
      for (let c = 0; c < 3; c++) {
        raw[py * (1 + size * 3) + 1 + px * 3 + c] = Math.round((INK[c] * inside + CREAM[c] * (samples - inside)) / samples);
      }
    }
  }
  return png(size, raw, 2);
}

for (const size of [16, 32, 48]) writeFileSync(path.join(out, `favicon-${size}.png`), favicon(size));
for (const size of [180, 192, 512]) writeFileSync(path.join(out, `icon-dot-${size}.png`), icon(size));

copyFileSync(source, path.join(out, 'logo.svg'));
