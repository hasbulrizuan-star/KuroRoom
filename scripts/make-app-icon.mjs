import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Generates a crisp 512x512 RGBA PNG app icon (matte #0b0b0c + #e85d2a aperture ring)
// using zero external dependencies so GitHub Actions can feed it to `tauri icon`.
const size = 512;
const raw = Buffer.alloc(size * (size * 4 + 1));

const cx = size / 2;
const cy = size / 2;

for (let y = 0; y < size; y++) {
  const rowStart = y * (size * 4 + 1);
  raw[rowStart] = 0; // PNG filter type 0
  for (let x = 0; x < size; x++) {
    const px = rowStart + 1 + x * 4;
    const dx = x - cx;
    const dy = y - cy;
    const dist = Math.hypot(dx, dy);

    // Rounded square mask
    const rx = Math.max(0, Math.abs(dx) - (size * 0.36));
    const ry = Math.max(0, Math.abs(dy) - (size * 0.36));
    const roundDist = Math.hypot(rx, ry);

    if (roundDist > size * 0.12) {
      raw[px] = 0;
      raw[px + 1] = 0;
      raw[px + 2] = 0;
      raw[px + 3] = 0;
      continue;
    }

    // Matte darkroom base (#0e0e10)
    let r = 14;
    let g = 14;
    let b = 16;

    // Subtle hairline inner bezel
    if (dist > 168 && dist < 176) {
      r = 46;
      g = 46;
      b = 54;
    }

    // Accent shutter ring (#e85d2a)
    if (dist >= 112 && dist <= 148) {
      r = 232;
      g = 93;
      b = 42;
    }

    // Inner lens dot (#f4f4f6)
    if (dist <= 44) {
      r = 244;
      g = 244;
      b = 246;
    }

    raw[px] = r;
    raw[px + 1] = g;
    raw[px + 2] = b;
    raw[px + 3] = 255;
  }
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const body = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(size, 0);
ihdr.writeUInt32BE(size, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const idat = zlib.deflateSync(raw, { level: 9 });
const png = Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);

const outPath = path.resolve('src-tauri', 'app-icon.png');
fs.mkdirSync(path.dirname(outPath), { recursive: true });
fs.writeFileSync(outPath, png);
console.log(`Generated ${outPath} (${png.length} bytes)`);
