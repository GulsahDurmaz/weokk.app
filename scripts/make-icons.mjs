// Generates the web app's brand assets from docs/design/weok-design/brand/weok-logo-flat.svg:
//   web/public/logo.svg            the wordmark, copied as is
//   web/public/icon.svg            the wordmark on a cream square (favicon)
//   web/public/icon-{180,192,512}.png  the same, rasterised here without any dependency
// The rasteriser only understands what that logo uses: absolute M/L/H/V/Q/C/Z paths,
// one knock-out circle (the mask), one clip rectangle and the red dot.
import { deflateSync, crc32 } from 'node:zlib';
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const source = path.join(root, 'docs', 'design', 'weok-design', 'brand', 'weok-logo-flat.svg');
const out = path.join(root, 'web', 'public');

const CREAM = [0xee, 0xeb, 0xe4];
const INK = [0x1a, 0x1a, 0x1a];
const RED = [0xd7, 0x26, 0x1e];
const PADDING = 0.12; // of the icon's width, left and right of the wordmark
const SUPERSAMPLE = 4;

const svg = readFileSync(source, 'utf8');
const numbers = (match) => match.slice(1).map(Number);
const [vbX, vbY, vbW, vbH] = numbers(svg.match(/viewBox="(\S+) (\S+) (\S+) (\S+)"/));
const [knockX, knockY, knockR] = numbers(svg.match(/<mask[^]*?<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)"/));
const [dotX, dotY, dotR] = numbers(svg.match(/<circle cx="([\d.]+)" cy="([\d.]+)" r="([\d.]+)" fill="#D7261E"/));
const [clipTop] = numbers(svg.match(/<clipPath id="xh"><rect x="[^"]+" y="([\d.]+)"/));

/** Turns path data into straight edges [x0, y0, x1, y1]. */
function flatten(d) {
  const edges = [];
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e[-+]?\d+)?/g);
  const arity = { M: 2, L: 2, H: 1, V: 1, Q: 4, C: 6, Z: 0 };
  let x = 0, y = 0, startX = 0, startY = 0, command = '';
  const line = (nx, ny) => { edges.push([x, y, nx, ny]); x = nx; y = ny; };
  const curve = (point) => { for (let i = 1; i <= 16; i++) line(...point(i / 16)); };
  for (let i = 0; i < tokens.length; ) {
    if (/[a-zA-Z]/.test(tokens[i])) command = tokens[i++];
    if (!(command in arity)) throw new Error(`Unsupported path command "${command}"`);
    const a = tokens.slice(i, i + arity[command]).map(Number);
    i += arity[command];
    const [x0, y0] = [x, y];
    if (command === 'M') { [x, y] = a; [startX, startY] = a; command = 'L'; }
    else if (command === 'L') line(a[0], a[1]);
    else if (command === 'H') line(a[0], y);
    else if (command === 'V') line(x, a[0]);
    else if (command === 'Z') line(startX, startY);
    else if (command === 'Q') curve((t) => [
      (1 - t) ** 2 * x0 + 2 * (1 - t) * t * a[0] + t * t * a[2],
      (1 - t) ** 2 * y0 + 2 * (1 - t) * t * a[1] + t * t * a[3],
    ]);
    else curve((t) => [
      (1 - t) ** 3 * x0 + 3 * (1 - t) ** 2 * t * a[0] + 3 * (1 - t) * t * t * a[2] + t ** 3 * a[4],
      (1 - t) ** 3 * y0 + 3 * (1 - t) ** 2 * t * a[1] + 3 * (1 - t) * t * t * a[3] + t ** 3 * a[5],
    ]);
  }
  return edges;
}

const shapes = [...svg.matchAll(/<path d="([^"]+)"( clip-path="url\(#xh\)")?/g)].map((match) => ({
  edges: flatten(match[1]),
  top: match[2] ? clipTop : -Infinity,
}));
if (shapes.length === 0) throw new Error('No paths found in the logo');

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function icon(size) {
  const n = size * SUPERSAMPLE;
  const scale = (n * (1 - 2 * PADDING)) / vbW; // logo units -> samples
  const offsetX = n * PADDING - vbX * scale;
  const offsetY = (n - vbH * scale) / 2 - vbY * scale;
  const ink = new Uint16Array(size * size);
  const red = new Uint16Array(size * size);
  const row = new Uint8Array(n);

  for (let sy = 0; sy < n; sy++) {
    const y = (sy + 0.5 - offsetY) / scale;
    row.fill(0);
    for (const shape of shapes) {
      if (y < shape.top) continue;
      // Non-zero winding: collect where the scanline crosses each edge, then fill between.
      const crossings = [];
      for (const [x0, y0, x1, y1] of shape.edges) {
        if ((y0 <= y && y < y1) || (y1 <= y && y < y0)) {
          crossings.push([x0 + ((y - y0) / (y1 - y0)) * (x1 - x0), y1 > y0 ? 1 : -1]);
        }
      }
      crossings.sort((a, b) => a[0] - b[0]);
      let winding = 0;
      for (let i = 0; i < crossings.length - 1; i++) {
        winding += crossings[i][1];
        if (winding === 0) continue;
        const from = Math.max(0, Math.ceil(crossings[i][0] * scale + offsetX - 0.5));
        const to = Math.min(n - 1, Math.floor(crossings[i + 1][0] * scale + offsetX - 0.5));
        for (let sx = from; sx <= to; sx++) row[sx] = 1;
      }
    }
    const pixelRow = Math.floor(sy / SUPERSAMPLE) * size;
    for (let sx = 0; sx < n; sx++) {
      const x = (sx + 0.5 - offsetX) / scale;
      const pixel = pixelRow + Math.floor(sx / SUPERSAMPLE);
      if (Math.hypot(x - dotX, y - dotY) < dotR) red[pixel]++;
      else if (row[sx] && Math.hypot(x - knockX, y - knockY) >= knockR) ink[pixel]++;
    }
  }

  const samples = SUPERSAMPLE * SUPERSAMPLE;
  const raw = Buffer.alloc(size * (1 + size * 3));
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      const i = py * size + px;
      const cream = samples - ink[i] - red[i];
      for (let c = 0; c < 3; c++) {
        raw[py * (1 + size * 3) + 1 + px * 3 + c] = Math.round(
          (INK[c] * ink[i] + RED[c] * red[i] + CREAM[c] * cream) / samples,
        );
      }
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

for (const size of [180, 192, 512]) writeFileSync(path.join(out, `icon-${size}.png`), icon(size));

copyFileSync(source, path.join(out, 'logo.svg'));

const width = 512 * (1 - 2 * PADDING);
const height = (width * vbH) / vbW;
const inner = svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '').trim();
writeFileSync(
  path.join(out, 'icon.svg'),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" fill="#EEEBE4"/>
<svg x="${512 * PADDING}" y="${(512 - height) / 2}" width="${width}" height="${height}" viewBox="${vbX} ${vbY} ${vbW} ${vbH}">
${inner}
</svg>
</svg>
`,
);
