import { ExifData } from './types';

export interface DecodedRawResult {
  objectUrl: string;
  width: number;
  height: number;
  format: string;
  exif: Partial<ExifData>;
  mode: 'embedded-preview' | 'raf-jpeg' | 'tiff-ifd-jpeg' | 'scanned-jpeg';
}

const MAX_SCAN_BYTES = 128 * 1024 * 1024; // Safety cap for huge files

function readUint32BE(view: DataView, offset: number): number {
  if (offset + 4 > view.byteLength) return 0;
  return view.getUint32(offset, false);
}

function readUint16(view: DataView, offset: number, le: boolean): number {
  if (offset + 2 > view.byteLength) return 0;
  return view.getUint16(offset, le);
}

function readUint32(view: DataView, offset: number, le: boolean): number {
  if (offset + 4 > view.byteLength) return 0;
  return view.getUint32(offset, le);
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  const end = Math.min(bytes.length, offset + length);
  let out = '';
  for (let i = offset; i < end; i++) {
    const ch = bytes[i];
    if (ch === 0) break;
    if (ch >= 32 && ch <= 126) out += String.fromCharCode(ch);
  }
  return out.trim();
}

function parseExifRational(view: DataView, offset: number, le: boolean): number {
  if (offset + 8 > view.byteLength) return 0;
  const num = view.getUint32(offset, le);
  const den = view.getUint32(offset + 4, le);
  return den === 0 ? 0 : num / den;
}

/**
 * Extracts TIFF/EXIF tags (camera, lens, exposure, ISO, dimensions) and any
 * JpegFromRawStart (0x0201) / JpegFromRawLength (0x0202) ranges from a TIFF-based RAW file.
 */
function parseTiffContainer(
  bytes: Uint8Array,
  tiffStart = 0
): {
  jpegRanges: Array<{ offset: number; length: number }>;
  exif: Partial<ExifData>;
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jpegRanges: Array<{ offset: number; length: number }> = [];
  const exif: Partial<ExifData> = {};

  if (tiffStart + 8 > bytes.length) return { jpegRanges, exif };
  const b0 = bytes[tiffStart];
  const b1 = bytes[tiffStart + 1];
  const le = b0 === 0x49 && b1 === 0x49; // 'II'
  const be = b0 === 0x4d && b1 === 0x4d; // 'MM'
  if (!le && !be) return { jpegRanges, exif };

  const magic = readUint16(view, tiffStart + 2, le);
  // Accept standard TIFF (42), Panasonic RW2 (85), Olympus ORF (0x4F52 / 0x5352)
  if (magic !== 42 && magic !== 85 && magic !== 0x4f52 && magic !== 0x5352) {
    return { jpegRanges, exif };
  }

  const visited = new Set<number>();

  const walkIFD = (relOffset: number, depth: number) => {
    if (depth > 4 || relOffset === 0 || visited.has(relOffset)) return;
    const ifdPos = tiffStart + relOffset;
    if (ifdPos + 2 > bytes.length) return;
    visited.add(relOffset);

    const entryCount = readUint16(view, ifdPos, le);
    if (entryCount > 512) return;

    let jpegOffset = 0;
    let jpegLen = 0;

    for (let i = 0; i < entryCount; i++) {
      const e = ifdPos + 2 + i * 12;
      if (e + 12 > bytes.length) break;
      const tag = readUint16(view, e, le);
      const type = readUint16(view, e + 2, le);
      const count = readUint32(view, e + 4, le);
      const valOff = readUint32(view, e + 8, le);

      // JPEGInterchangeFormat (0x0201) & Length (0x0202)
      if (tag === 0x0201) {
        jpegOffset = tiffStart + valOff;
      } else if (tag === 0x0202) {
        jpegLen = valOff;
      }
      // SubIFDs (0x014A)
      else if (tag === 0x014a) {
        if (count === 1) {
          walkIFD(valOff, depth + 1);
        } else if (count > 1 && count <= 12) {
          const arrPos = tiffStart + valOff;
          for (let k = 0; k < count; k++) {
            const subOff = readUint32(view, arrPos + k * 4, le);
            walkIFD(subOff, depth + 1);
          }
        }
      }
      // ExifIFD (0x8769)
      else if (tag === 0x8769) {
        walkIFD(valOff, depth + 1);
      }
      // Sony / Fuji / Nikon PreviewImage IFD pointers
      else if (tag === 0x0200 || tag === 0x0111) {
        // Skip raw strip offsets unless JPEG signature confirmed below
      }
      // Camera Model (0x0110)
      else if (tag === 0x0110 && type === 2 && count > 0 && count < 80) {
        const str = count <= 4 ? readAscii(bytes, e + 8, count) : readAscii(bytes, tiffStart + valOff, count);
        if (str) exif.camera = str;
      }
      // Lens Model (0xA434)
      else if (tag === 0xa434 && type === 2 && count > 0 && count < 100) {
        const str = readAscii(bytes, tiffStart + valOff, count);
        if (str) exif.lens = str;
      }
      // DateTimeOriginal (0x9003)
      else if (tag === 0x9003 && type === 2 && count >= 19) {
        const str = readAscii(bytes, tiffStart + valOff, 19);
        if (str) exif.capturedAt = str.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3');
      }
      // ExposureTime (0x829A)
      else if (tag === 0x829a && type === 5) {
        const t = parseExifRational(view, tiffStart + valOff, le);
        if (t > 0) {
          exif.shutterSpeed = t >= 1 ? `${t.toFixed(1)}s` : `1/${Math.round(1 / t)}`;
        }
      }
      // FNumber (0x829D)
      else if (tag === 0x829d && type === 5) {
        const f = parseExifRational(view, tiffStart + valOff, le);
        if (f > 0 && f < 64) exif.aperture = `f/${f.toFixed(1)}`;
      }
      // ISO (0x8827)
      else if (tag === 0x8827 && (type === 3 || type === 4)) {
        const iso = type === 3 ? readUint16(view, e + 8, le) : valOff;
        if (iso >= 25 && iso <= 1600000) exif.iso = iso;
      }
      // FocalLength (0x920A)
      else if (tag === 0x920a && type === 5) {
        const fl = parseExifRational(view, tiffStart + valOff, le);
        if (fl > 0 && fl < 2000) exif.focalLength = `${Math.round(fl)}mm`;
      }
    }

    if (
      jpegOffset > 0 &&
      jpegLen > 8192 &&
      jpegOffset + 3 < bytes.length &&
      bytes[jpegOffset] === 0xff &&
      bytes[jpegOffset + 1] === 0xd8 &&
      bytes[jpegOffset + 2] === 0xff
    ) {
      const safeLen = Math.min(jpegLen, bytes.length - jpegOffset);
      jpegRanges.push({ offset: jpegOffset, length: safeLen });
    }

    // Follow Next IFD pointer
    const nextPtrPos = ifdPos + 2 + entryCount * 12;
    if (nextPtrPos + 4 <= bytes.length) {
      const nextOff = readUint32(view, nextPtrPos, le);
      if (nextOff > 0) walkIFD(nextOff, depth + 1);
    }
  };

  const firstIfd = readUint32(view, tiffStart + 4, le);
  walkIFD(firstIfd, 0);

  return { jpegRanges, exif };
}

/**
 * Finds the end of a JPEG stream starting at `start` (must point to 0xFF 0xD8 0xFF)
 * by skipping nested APP/marker segments and tracking SOS scan data properly.
 */
function findJpegEnd(bytes: Uint8Array, start: number, maxEnd: number): number {
  let i = start + 2;
  const limit = Math.min(bytes.length - 1, maxEnd);
  while (i < limit) {
    if (bytes[i] !== 0xff) {
      i++;
      continue;
    }
    // Skip padding 0xFF bytes
    while (i < limit && bytes[i] === 0xff) i++;
    if (i >= limit) break;
    const marker = bytes[i++];
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      continue;
    }
    if (marker === 0xd9) {
      return i; // Include EOI marker
    }
    if (marker === 0xda) {
      // Start of Scan: skip header length, then scan until real EOI (0xFF 0xD9)
      if (i + 2 > limit) return -1;
      const segLen = (bytes[i] << 8) | bytes[i + 1];
      i += segLen;
      while (i < limit) {
        if (bytes[i] === 0xff) {
          const next = bytes[i + 1];
          if (next === 0xd9) return i + 2;
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
            i += 2;
            continue;
          }
          if (next === 0xff) {
            i++;
            continue;
          }
        }
        i++;
      }
      return -1;
    }
    // Variable length segment (APPn, DQT, DHT, SOFn, DRI, COM, etc.)
    if (i + 2 > limit) return -1;
    const segLen = (bytes[i] << 8) | bytes[i + 1];
    if (segLen < 2) return -1;
    i += segLen;
  }
  return -1;
}

/**
 * Fast fallback scanner for embedded JPEG previews inside ARW, CR2, CR3, NEF, DNG, ORF, RW2, PEF.
 * Properly handles SOI->EOI marker segments so it skips tiny EXIF thumbnails and picks the full preview.
 */
function scanEmbeddedJpegs(bytes: Uint8Array, limitLen: number): Array<{ offset: number; length: number }> {
  const candidates: Array<{ offset: number; length: number }> = [];
  const maxScan = Math.min(bytes.length - 4, limitLen);
  let i = 0;

  while (i < maxScan) {
    if (
      bytes[i] === 0xff &&
      bytes[i + 1] === 0xd8 &&
      bytes[i + 2] === 0xff &&
      (bytes[i + 3] === 0xe0 || bytes[i + 3] === 0xe1 || bytes[i + 3] === 0xdb || bytes[i + 3] === 0xc0 || bytes[i + 3] === 0xee)
    ) {
      const end = findJpegEnd(bytes, i, Math.min(bytes.length, i + 45 * 1024 * 1024));
      if (end > i + 16384) {
        candidates.push({ offset: i, length: end - i });
        i = end;
        continue;
      }
      i += 4;
      continue;
    }
    i++;
  }

  return candidates;
}

function tryDecodeBlobUrl(blob: Blob): Promise<{ url: string; width: number; height: number } | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      if (img.naturalWidth >= 120 && img.naturalHeight >= 80) {
        resolve({ url, width: img.naturalWidth, height: img.naturalHeight });
      } else {
        URL.revokeObjectURL(url);
        resolve(null);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(null);
    };
    img.src = url;
  });
}

/**
 * Decodes camera RAW files (ARW, CR2, CR3, NEF, RAF, DNG, ORF, RW2, PEF) directly in the browser
 * by extracting the highest-resolution embedded JPEG preview and reading EXIF metadata.
 */
export async function decodeRawFileInBrowser(file: File): Promise<DecodedRawResult> {
  const ext = (file.name.split('.').pop() || 'RAW').toUpperCase();
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const view = new DataView(buf);

  const candidates: Array<{
    offset: number;
    length: number;
    mode: DecodedRawResult['mode'];
  }> = [];
  let exif: Partial<ExifData> = {};

  // 1. Fujifilm .RAF container: "FUJIFILMCCD-RAW" magic, JPEG offset @ 0x54, length @ 0x58
  if (bytes.length > 0x60 && readAscii(bytes, 0, 15) === 'FUJIFILMCCD-RAW') {
    const jOff = readUint32BE(view, 0x54);
    const jLen = readUint32BE(view, 0x58);
    if (jOff > 0 && jLen > 4096 && jOff + jLen <= bytes.length) {
      candidates.push({ offset: jOff, length: jLen, mode: 'raf-jpeg' });
    }
  }

  // 2. TIFF/IFD parser for ARW, CR2, NEF, DNG, ORF, RW2, PEF
  const tiffRes = parseTiffContainer(bytes, 0);
  exif = { ...tiffRes.exif };
  for (const r of tiffRes.jpegRanges) {
    candidates.push({ ...r, mode: 'tiff-ifd-jpeg' });
  }

  // 3. Fallback full-stream JPEG marker scanner (handles CR3 ISOBMFF, Sony ARW previews, DNG)
  const scanned = scanEmbeddedJpegs(bytes, MAX_SCAN_BYTES);
  for (const r of scanned) {
    candidates.push({ ...r, mode: 'scanned-jpeg' });
  }

  // Deduplicate and try largest embedded previews first
  const seen = new Set<string>();
  const unique = candidates
    .filter((c) => {
      const k = `${c.offset}:${c.length}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    })
    .sort((a, b) => b.length - a.length);

  for (const cand of unique.slice(0, 8)) {
    const slice = bytes.subarray(cand.offset, cand.offset + cand.length);
    const blob = new Blob([slice], { type: 'image/jpeg' });
    const decoded = await tryDecodeBlobUrl(blob);
    if (decoded) {
      // Also parse EXIF inside the extracted JPEG's APP1 segment if main header lacked camera/lens
      if (!exif.camera || !exif.iso) {
        const app1 = extractExifFromJpeg(slice);
        exif = { ...app1, ...exif };
      }
      return {
        objectUrl: decoded.url,
        width: decoded.width,
        height: decoded.height,
        format: ext,
        exif,
        mode: cand.mode,
      };
    }
  }

  // 4. Last resort: let the browser try native TIFF/DNG decode directly
  const directBlob = new Blob([bytes], { type: file.type || 'application/octet-stream' });
  const direct = await tryDecodeBlobUrl(directBlob);
  if (direct) {
    return {
      objectUrl: direct.url,
      width: direct.width,
      height: direct.height,
      format: ext,
      exif,
      mode: 'embedded-preview',
    };
  }

  throw new Error(
    `No readable preview found in ${file.name}. Compressed sensor-only RAW files require the desktop LibRaw decoder.`
  );
}

function extractExifFromJpeg(jpegBytes: Uint8Array): Partial<ExifData> {
  if (jpegBytes.length < 32 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) return {};
  let i = 2;
  while (i + 4 < Math.min(jpegBytes.length, 65536)) {
    if (jpegBytes[i] !== 0xff) break;
    const marker = jpegBytes[i + 1];
    const len = (jpegBytes[i + 2] << 8) | jpegBytes[i + 3];
    if (marker === 0xe1 && len > 10 && readAscii(jpegBytes, i + 4, 6) === 'Exif') {
      return parseTiffContainer(jpegBytes, i + 10).exif;
    }
    if (marker === 0xda) break;
    i += 2 + len;
  }
  return {};
}
