// Generates the PWA icons (an ink circle on cream) as PNGs, without any dependency.
import { deflateSync, crc32 } from 'node:zlib';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

const CREAM = [0xee, 0xeb, 0xe4];
const INK = [0x1a, 0x1a, 0x1a];
const out = path.resolve(import.meta.dirname, '..', 'web', 'public');

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function icon(size) {
  const radius = size * 0.28;
  const center = size / 2;
  const raw = Buffer.alloc(size * (1 + size * 3));
  for (let y = 0; y < size; y++) {
    const row = y * (1 + size * 3);
    for (let x = 0; x < size; x++) {
      const distance = Math.hypot(x + 0.5 - center, y + 0.5 - center);
      const ink = Math.min(1, Math.max(0, radius - distance + 0.5));
      for (let c = 0; c < 3; c++) {
        raw[row + 1 + x * 3 + c] = Math.round(INK[c] * ink + CREAM[c] * (1 - ink));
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

for (const size of [180, 192, 512]) {
  writeFileSync(path.join(out, `icon-${size}.png`), icon(size));
}
