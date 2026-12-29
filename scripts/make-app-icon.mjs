import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Zero-dependency Tauri v2 Windows icon generator.
// Writes 32x32.png, 128x128.png, 128x128@2x.png (256x256), and a valid PNG-in-ICO icon.ico
// directly into src-tauri/icons/ (no external @tauri-apps/cli icon step required in CI).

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

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const body = Buffer.concat([t, data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function renderIconPng(size) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const cx = size / 2;
  const cy = size / 2;
  const s = size / 512;

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    for (let x = 0; x < size; x++) {
      const px = rowStart + 1 + x * 4;
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      const rx = Math.max(0, Math.abs(dx) - size * 0.36);
      const ry = Math.max(0, Math.abs(dy) - size * 0.36);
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

      // Subtle inner bezel
      if (dist > 168 * s && dist < 176 * s) {
        r = 46;
        g = 46;
        b = 54;
      }

      // Shutter accent ring (#e85d2a)
      if (dist >= 112 * s && dist <= 148 * s) {
        r = 232;
        g = 93;
        b = 42;
      }

      // Crisp inner aperture dot (#f4f4f6)
      if (dist <= 44 * s) {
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

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function wrapPngInIco(pngBuf, size) {
  // ICONDIR (6 bytes) + ICONDIRENTRY (16 bytes) + PNG payload
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: 1 = icon
  header.writeUInt16LE(1, 4); // count: 1 image

  const entry = Buffer.alloc(16);
  entry[0] = size >= 256 ? 0 : size; // width (0 means 256)
  entry[1] = size >= 256 ? 0 : size; // height
  entry[2] = 0; // palette count
  entry[3] = 0; // reserved
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(pngBuf.length, 8); // image bytes size
  entry.writeUInt32LE(6 + 16, 12); // offset to image data

  return Buffer.concat([header, entry, pngBuf]);
}

const iconsDir = path.resolve('src-tauri', 'icons');
fs.mkdirSync(iconsDir, { recursive: true });

const p32 = renderIconPng(32);
const p128 = renderIconPng(128);
const p256 = renderIconPng(256);
const ico = wrapPngInIco(p256, 256);

fs.writeFileSync(path.join(iconsDir, '32x32.png'), p32);
fs.writeFileSync(path.join(iconsDir, '128x128.png'), p128);
fs.writeFileSync(path.join(iconsDir, '128x128@2x.png'), p256);
fs.writeFileSync(path.join(iconsDir, 'icon.ico'), ico);

// Also keep root app-icon.png at 512px for reference
const p512 = renderIconPng(512);
fs.writeFileSync(path.resolve('src-tauri', 'app-icon.png'), p512);

console.log(
  `Generated Tauri icons in ${iconsDir}: 32x32.png (${p32.length}B), 128x128.png (${p128.length}B), 128x128@2x.png (${p256.length}B), icon.ico (${ico.length}B)`
);
