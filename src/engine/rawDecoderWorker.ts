// Dedicated Web Worker for ultra-fast, format-safe RAW embedded preview extraction.
// - Parses TIFF/IFD/SubIFD tags properly (NewSubfileType, Compression, PhotometricInterpretation,
//   StripOffsets/StripByteCounts, JPEGInterchangeFormat, Orientation, EXIF).
// - Skips LinearRaw (34892), CFA (32803), Lossy Linear DNG (compression 34892), lossless SOF3,
//   and non-8-bit/non-YCbCr sensor streams (critical for DxO PureRAW DeepPRIME XD2s DNG files!).
// - Falls back to decoding uncompressed 8-bit RGB preview strips inside DNG when present.
// - Scores decoded candidates on a 48x48 OffscreenCanvas to reject crushed/posterized raw blobs.
// - Bakes EXIF/TIFF orientation upright so both <img> filmstrip and WebGL2 canvas match.

export interface RawWorkerRequest {
  id: string;
  file: File;
}

export interface RawWorkerResponse {
  id: string;
  ok: boolean;
  error?: string;
  jpegBuffer?: ArrayBuffer;
  width?: number;
  height?: number;
  format?: string;
  orientation?: number;
  rotate90?: 0 | 1 | 2 | 3;
  mode?: 'raf-jpeg' | 'tiff-ifd-jpeg' | 'dng-rgb-strip' | 'scanned-jpeg' | 'direct';
  elapsedMs: number;
  exif?: {
    camera?: string;
    lens?: string;
    focalLength?: string;
    aperture?: string;
    shutterSpeed?: string;
    iso?: number;
    capturedAt?: string;
  };
}

interface TiffJpegRange {
  offset: number;
  length: number;
  priority: number;
  width: number;
  height: number;
  subfileType: number;
  photometric: number;
  compression: number;
}

interface UncompressedRgbPreview {
  offset: number;
  length: number;
  width: number;
  height: number;
  rowsPerStrip: number;
  stripOffsets: number[];
  stripByteCounts: number[];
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

function readUIntArray(
  view: DataView,
  tiffStart: number,
  entryOffset: number,
  type: number,
  count: number,
  le: boolean
): number[] {
  const out: number[] = [];
  if (count === 0 || count > 4096) return out;
  const elemSize = type === 3 ? 2 : type === 4 ? 4 : type === 1 ? 1 : 0;
  if (elemSize === 0) return out;
  const totalBytes = count * elemSize;
  const dataPos = totalBytes <= 4 ? entryOffset + 8 : tiffStart + view.getUint32(entryOffset + 8, le);
  if (dataPos < 0 || dataPos + totalBytes > view.byteLength) return out;
  for (let i = 0; i < count; i++) {
    const p = dataPos + i * elemSize;
    if (type === 1) out.push(view.getUint8(p));
    else if (type === 3) out.push(view.getUint16(p, le));
    else out.push(view.getUint32(p, le));
  }
  return out;
}

function readFirstUInt(
  view: DataView,
  entryOffset: number,
  type: number,
  le: boolean
): number {
  if (type === 3) return view.getUint16(entryOffset + 8, le);
  if (type === 4) return view.getUint32(entryOffset + 8, le);
  if (type === 1) return view.getUint8(entryOffset + 8);
  return view.getUint32(entryOffset + 8, le);
}

function parseTiffHeader(bytes: Uint8Array, tiffStart = 0) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const jpegRanges: TiffJpegRange[] = [];
  const rgbPreviews: UncompressedRgbPreview[] = [];
  const exif: NonNullable<RawWorkerResponse['exif']> = {};
  let orientation = 1;

  if (tiffStart + 8 > bytes.length) return { jpegRanges, rgbPreviews, exif, orientation };
  const le = bytes[tiffStart] === 0x49 && bytes[tiffStart + 1] === 0x49;
  const be = bytes[tiffStart] === 0x4d && bytes[tiffStart + 1] === 0x4d;
  if (!le && !be) return { jpegRanges, rgbPreviews, exif, orientation };

  const magic = view.getUint16(tiffStart + 2, le);
  if (magic !== 42 && magic !== 85 && magic !== 0x4f52 && magic !== 0x5352) {
    return { jpegRanges, rgbPreviews, exif, orientation };
  }

  const visited = new Set<number>();
  const walkIFD = (relOffset: number, depth: number) => {
    if (depth > 4 || relOffset === 0 || visited.has(relOffset)) return;
    const ifdPos = tiffStart + relOffset;
    if (ifdPos + 2 > bytes.length) return;
    visited.add(relOffset);

    const entryCount = view.getUint16(ifdPos, le);
    if (entryCount > 512) return;

    let subfileType = -1;
    let width = 0;
    let height = 0;
    let bitsPerSample: number[] = [];
    let compression = 0;
    let photometric = -1;
    let samplesPerPixel = 0;
    let rowsPerStrip = 0;
    let jpegOff = 0;
    let jpegLen = 0;
    let stripOffsets: number[] = [];
    let stripByteCounts: number[] = [];
    let ifdOrientation = 0;

    for (let i = 0; i < entryCount; i++) {
      const e = ifdPos + 2 + i * 12;
      if (e + 12 > bytes.length) break;
      const tag = view.getUint16(e, le);
      const type = view.getUint16(e + 2, le);
      const count = view.getUint32(e + 4, le);
      const valOff = view.getUint32(e + 8, le);

      switch (tag) {
        case 0x00fe:
          subfileType = readFirstUInt(view, e, type, le);
          break;
        case 0x0100:
          width = readFirstUInt(view, e, type, le);
          break;
        case 0x0101:
          height = readFirstUInt(view, e, type, le);
          break;
        case 0x0102:
          bitsPerSample = readUIntArray(view, tiffStart, e, type, count, le);
          break;
        case 0x0103:
          compression = readFirstUInt(view, e, type, le);
          break;
        case 0x0106:
          photometric = readFirstUInt(view, e, type, le);
          break;
        case 0x0111:
          stripOffsets = readUIntArray(view, tiffStart, e, type, count, le);
          break;
        case 0x0112:
          ifdOrientation = readFirstUInt(view, e, type, le);
          if (ifdOrientation >= 1 && ifdOrientation <= 8 && orientation === 1) {
            orientation = ifdOrientation;
          }
          break;
        case 0x0115:
          samplesPerPixel = readFirstUInt(view, e, type, le);
          break;
        case 0x0116:
          rowsPerStrip = readFirstUInt(view, e, type, le);
          break;
        case 0x0117:
          stripByteCounts = readUIntArray(view, tiffStart, e, type, count, le);
          break;
        case 0x0201:
          jpegOff = tiffStart + valOff;
          break;
        case 0x0202:
          jpegLen = valOff;
          break;
        case 0x014a:
          if (count === 1) walkIFD(valOff, depth + 1);
          else if (count > 1 && count <= 12) {
            const arr = tiffStart + valOff;
            if (arr + count * 4 <= bytes.length) {
              for (let k = 0; k < count; k++) walkIFD(view.getUint32(arr + k * 4, le), depth + 1);
            }
          }
          break;
        case 0x8769:
          walkIFD(valOff, depth + 1);
          break;
        case 0x0110:
          if (type === 2 && count > 0 && count < 80) {
            const s = count <= 4 ? readAscii(bytes, e + 8, count) : readAscii(bytes, tiffStart + valOff, count);
            if (s) exif.camera = s;
          }
          break;
        case 0xa434:
          if (type === 2 && count > 0 && count < 100) {
            const s = readAscii(bytes, tiffStart + valOff, count);
            if (s) exif.lens = s;
          }
          break;
        case 0x9003:
          if (type === 2 && count >= 19) {
            const s = readAscii(bytes, tiffStart + valOff, 19);
            if (s) exif.capturedAt = s.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3');
          }
          break;
        case 0x829a:
          if (type === 5) {
            const t = parseExifRational(view, tiffStart + valOff, le);
            if (t > 0) exif.shutterSpeed = t >= 1 ? `${t.toFixed(1)}s` : `1/${Math.round(1 / t)}`;
          }
          break;
        case 0x829d:
          if (type === 5) {
            const f = parseExifRational(view, tiffStart + valOff, le);
            if (f > 0 && f < 64) exif.aperture = `f/${f.toFixed(1)}`;
          }
          break;
        case 0x8827:
          if (type === 3 || type === 4) {
            const iso = type === 3 ? view.getUint16(e + 8, le) : valOff;
            if (iso >= 25 && iso <= 1600000) exif.iso = iso;
          }
          break;
        case 0x920a:
          if (type === 5) {
            const fl = parseExifRational(view, tiffStart + valOff, le);
            if (fl > 0 && fl < 2000) exif.focalLength = `${Math.round(fl)}mm`;
          }
          break;
      }
    }

    const isRawSensorIfd =
      photometric === 34892 || // LinearRaw
      photometric === 32803 || // CFA
      compression === 34892 || // Adobe Lossy DNG (linear!)
      compression === 32767 || // Sony ARW raw
      compression === 32770 ||
      compression === 32773;

    // 1. Explicit JPEGInterchangeFormat (0x0201 / 0x0202)
    if (jpegOff > 0 && jpegLen > 8192 && !isRawSensorIfd) {
      const priority =
        (subfileType === 1 ? 120 : 60) +
        (photometric === 6 ? 40 : 0) +
        (compression === 6 || compression === 7 ? 20 : 0);
      jpegRanges.push({
        offset: jpegOff,
        length: jpegLen,
        priority,
        width,
        height,
        subfileType,
        photometric,
        compression,
      });
    }

    // 2. Single-strip JPEG preview via StripOffsets (0x0111 / 0x0117) — used by DNG & DxO PureRAW!
    if (
      !isRawSensorIfd &&
      (compression === 6 || compression === 7) &&
      stripOffsets.length === 1 &&
      stripByteCounts.length === 1 &&
      stripByteCounts[0] > 8192
    ) {
      const priority =
        (subfileType === 1 ? 130 : 70) +
        (photometric === 6 ? 50 : photometric === 2 ? -20 : 0);
      jpegRanges.push({
        offset: tiffStart + stripOffsets[0],
        length: stripByteCounts[0],
        priority,
        width,
        height,
        subfileType,
        photometric,
        compression,
      });
    }

    // 3. Uncompressed 8-bit RGB reduced-resolution preview strip (very common in DxO PureRAW DNGs!)
    const is8BitRgb =
      compression === 1 &&
      photometric === 2 &&
      samplesPerPixel === 3 &&
      bitsPerSample.length >= 3 &&
      bitsPerSample[0] === 8 &&
      bitsPerSample[1] === 8 &&
      bitsPerSample[2] === 8;

    if (is8BitRgb && width >= 160 && height >= 120 && width <= 4096 && height <= 4096) {
      if (stripOffsets.length > 0 && stripOffsets.length === stripByteCounts.length) {
        const totalBytes = stripByteCounts.reduce((a, b) => a + b, 0);
        const expectedBytes = width * height * 3;
        if (totalBytes >= expectedBytes && totalBytes <= 64 * 1024 * 1024) {
          rgbPreviews.push({
            offset: tiffStart + stripOffsets[0],
            length: totalBytes,
            width,
            height,
            rowsPerStrip: rowsPerStrip || height,
            stripOffsets: stripOffsets.map((o) => tiffStart + o),
            stripByteCounts,
          });
        }
      }
    }

    const nextPtr = ifdPos + 2 + entryCount * 12;
    if (nextPtr + 4 <= bytes.length) {
      const nextOff = view.getUint32(nextPtr, le);
      if (nextOff > 0) walkIFD(nextOff, depth + 1);
    }
  };

  walkIFD(view.getUint32(tiffStart + 4, le), 0);
  return { jpegRanges, rgbPreviews, exif, orientation };
}

interface JpegHeaderInfo {
  displayable: boolean;
  hasJfifOrExif: boolean;
  isAdobeRgbTransform0: boolean;
  isProgressive: boolean;
  sofWidth: number;
  sofHeight: number;
  components: number;
  precision: number;
}

/**
 * Inspects a candidate JPEG header up to SOS (0xFF 0xDA) to reject lossless RAW (SOF3),
 * 12/16-bit sensor streams, single-plane CFA streams, CMYK, and Adobe transform=0 raw RGB.
 */
function inspectJpegHeader(bytes: Uint8Array, start = 0, maxLen = 65536): JpegHeaderInfo {
  const empty: JpegHeaderInfo = {
    displayable: false,
    hasJfifOrExif: false,
    isAdobeRgbTransform0: false,
    isProgressive: false,
    sofWidth: 0,
    sofHeight: 0,
    components: 0,
    precision: 0,
  };
  if (start + 4 > bytes.length || bytes[start] !== 0xff || bytes[start + 1] !== 0xd8) {
    return empty;
  }
  const limit = Math.min(bytes.length - 1, start + maxLen);
  let i = start + 2;
  let hasJfifOrExif = false;
  let isAdobeRgbTransform0 = false;
  let isProgressive = false;
  let sofValid = false;
  let sofWidth = 0;
  let sofHeight = 0;
  let components = 0;
  let precision = 0;

  while (i < limit) {
    if (bytes[i] !== 0xff) {
      return empty;
    }
    while (i < limit && bytes[i] === 0xff) i++;
    if (i >= limit) return empty;
    const marker = bytes[i++];

    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0xd9) break;
    if (marker === 0xda) break; // SOS reached

    if (i + 2 > limit) return empty;
    const segLen = (bytes[i] << 8) | bytes[i + 1];
    if (segLen < 2 || i + segLen > bytes.length) return empty;

    if (marker === 0xe0 && segLen >= 7 && readAscii(bytes, i + 2, 4) === 'JFIF') {
      hasJfifOrExif = true;
    } else if (marker === 0xe1 && segLen >= 8 && readAscii(bytes, i + 2, 4) === 'Exif') {
      hasJfifOrExif = true;
    } else if (marker === 0xee && segLen >= 14 && readAscii(bytes, i + 2, 5) === 'Adobe') {
      const colorTransform = bytes[i + 13];
      if (colorTransform === 0) {
        isAdobeRgbTransform0 = true;
      }
    } else if (
      marker === 0xc3 || // SOF3 lossless JPEG (RAW sensor!)
      marker === 0xc5 ||
      marker === 0xc6 ||
      marker === 0xc7 ||
      marker === 0xc9 ||
      marker === 0xca ||
      marker === 0xcb ||
      marker === 0xcd ||
      marker === 0xce ||
      marker === 0xcf
    ) {
      return empty;
    } else if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
      if (segLen < 11) return empty;
      precision = bytes[i + 2];
      sofHeight = (bytes[i + 3] << 8) | bytes[i + 4];
      sofWidth = (bytes[i + 5] << 8) | bytes[i + 6];
      components = bytes[i + 7];
      isProgressive = marker === 0xc2;
      if (precision !== 8 || components !== 3 || sofWidth < 160 || sofHeight < 120) {
        return empty;
      }
      sofValid = true;
    }

    i += segLen;
  }

  return {
    displayable: sofValid,
    hasJfifOrExif,
    isAdobeRgbTransform0,
    isProgressive,
    sofWidth,
    sofHeight,
    components,
    precision,
  };
}

/**
 * SIMD-accelerated JPEG EOI finder using native Uint8Array.indexOf(0xFF).
 */
function findJpegEndFast(bytes: Uint8Array, start: number, maxEnd: number): number {
  const limit = Math.min(bytes.length - 1, maxEnd);
  let i = start + 2;

  while (i < limit) {
    const ff = bytes.indexOf(0xff, i);
    if (ff === -1 || ff >= limit) return -1;
    let p = ff + 1;
    while (p < limit && bytes[p] === 0xff) p++;
    if (p >= limit) return -1;
    const marker = bytes[p++];

    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i = p;
      continue;
    }
    if (marker === 0xd9) return p;

    if (marker === 0xda) {
      if (p + 2 > limit) return -1;
      const segLen = (bytes[p] << 8) | bytes[p + 1];
      let s = p + segLen;
      while (s < limit) {
        const sff = bytes.indexOf(0xff, s);
        if (sff === -1 || sff >= limit) return -1;
        const next = bytes[sff + 1];
        if (next === 0xd9) return sff + 2;
        if (next === 0xff) {
          s = sff + 1;
        } else {
          s = sff + 2;
        }
      }
      return -1;
    }

    if (p + 2 > limit) return -1;
    const segLen = (bytes[p] << 8) | bytes[p + 1];
    if (segLen < 2) return -1;
    i = p + segLen;
  }
  return -1;
}

/**
 * SIMD-accelerated SOI scanner that validates JPEG headers up front and rejects
 * lossless RAW / LinearRaw / non-8-bit / non-3-component streams.
 */
function scanJpegsFast(
  bytes: Uint8Array,
  maxBytes: number
): Array<{ offset: number; length: number; info: JpegHeaderInfo }> {
  const candidates: Array<{ offset: number; length: number; info: JpegHeaderInfo }> = [];
  const limit = Math.min(bytes.length - 4, maxBytes);
  let pos = 0;

  while (pos < limit) {
    const ff = bytes.indexOf(0xff, pos);
    if (ff === -1 || ff >= limit) break;
    if (
      bytes[ff + 1] === 0xd8 &&
      bytes[ff + 2] === 0xff &&
      (bytes[ff + 3] === 0xe0 ||
        bytes[ff + 3] === 0xe1 ||
        bytes[ff + 3] === 0xdb ||
        bytes[ff + 3] === 0xc0 ||
        bytes[ff + 3] === 0xc2)
    ) {
      const info = inspectJpegHeader(bytes, ff);
      if (!info.displayable) {
        pos = ff + 4;
        continue;
      }
      const end = findJpegEndFast(bytes, ff, Math.min(bytes.length, ff + 30 * 1024 * 1024));
      if (end > ff + 16384) {
        candidates.push({ offset: ff, length: end - ff, info });
        pos = end;
        continue;
      }
      pos = ff + 4;
      continue;
    }
    pos = ff + 1;
  }
  return candidates;
}

function extractExifFromJpeg(jpegBytes: Uint8Array) {
  if (jpegBytes.length < 32 || jpegBytes[0] !== 0xff || jpegBytes[1] !== 0xd8) {
    return { exif: {}, orientation: 1 };
  }
  let i = 2;
  const maxI = Math.min(jpegBytes.length, 65536);
  while (i + 4 < maxI) {
    if (jpegBytes[i] !== 0xff) break;
    const marker = jpegBytes[i + 1];
    const len = (jpegBytes[i + 2] << 8) | jpegBytes[i + 3];
    if (marker === 0xe1 && len > 10 && readAscii(jpegBytes, i + 4, 6) === 'Exif') {
      const parsed = parseTiffHeader(jpegBytes, i + 10);
      return { exif: parsed.exif, orientation: parsed.orientation };
    }
    if (marker === 0xda) break;
    i += 2 + len;
  }
  return { exif: {}, orientation: 1 };
}

function orientationToRotate90(orientation: number): 0 | 1 | 2 | 3 {
  if (orientation === 6) return 1; // 90 CW
  if (orientation === 3) return 2; // 180
  if (orientation === 8) return 3; // 270 CW (90 CCW)
  return 0;
}

interface DecodedCandidate {
  width: number;
  height: number;
  buffer: ArrayBuffer;
  score: number;
  rotate90: 0 | 1 | 2 | 3;
}

function evaluateImageQuality(bmp: ImageBitmap): {
  valid: boolean;
  score: number;
  meanLuma: number;
  nearBlackPct: number;
  posterizedPct: number;
} {
  if (typeof OffscreenCanvas === 'undefined') {
    return { valid: true, score: 50, meanLuma: 0.4, nearBlackPct: 0, posterizedPct: 0 };
  }
  try {
    const sw = 48;
    const sh = 48;
    const c = new OffscreenCanvas(sw, sh);
    const ctx = c.getContext('2d');
    if (!ctx) return { valid: true, score: 50, meanLuma: 0.4, nearBlackPct: 0, posterizedPct: 0 };
    ctx.drawImage(bmp, 0, 0, sw, sh);
    const data = ctx.getImageData(0, 0, sw, sh).data;
    const n = sw * sh;
    let sumL = 0;
    let sumL2 = 0;
    let nearBlack = 0;
    let posterized = 0;

    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const l = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      sumL += l;
      sumL2 += l * l;
      if (r < 10 && g < 10 && b < 10) nearBlack++;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      // Signature of corrupted/linear-unconverted JPEG: extreme single-channel saturation on dark background
      if (mx > 180 && mn < 20) posterized++;
    }

    const meanLuma = sumL / n;
    const variance = Math.max(0, sumL2 / n - meanLuma * meanLuma);
    const stdDev = Math.sqrt(variance);
    const nearBlackPct = nearBlack / n;
    const posterizedPct = posterized / n;

    // Hard-reject obviously corrupted/linear-raw frames (pitch black with extreme primary blobs)
    const isLinearCorrupt =
      (nearBlackPct > 0.78 && meanLuma < 0.06) ||
      (posterizedPct > 0.28 && nearBlackPct > 0.45) ||
      (stdDev < 0.015 && (meanLuma < 0.03 || meanLuma > 0.97));

    let score = 100;
    score -= nearBlackPct * 70;
    score -= posterizedPct * 120;
    score += Math.min(25, stdDev * 100);
    if (meanLuma >= 0.14 && meanLuma <= 0.78) score += 20;

    return { valid: !isLinearCorrupt, score, meanLuma, nearBlackPct, posterizedPct };
  } catch {
    return { valid: true, score: 50, meanLuma: 0.4, nearBlackPct: 0, posterizedPct: 0 };
  }
}

async function bakeOrientedJpeg(
  bmp: ImageBitmap,
  orientation: number
): Promise<{ width: number; height: number; buffer: ArrayBuffer } | null> {
  if (typeof OffscreenCanvas === 'undefined') return null;
  try {
    const swap = orientation === 5 || orientation === 6 || orientation === 7 || orientation === 8;
    const maxEdge = 2400;
    const scale = Math.min(1, maxEdge / Math.max(bmp.width, bmp.height));
    const dw = Math.max(1, Math.round(bmp.width * scale));
    const dh = Math.max(1, Math.round(bmp.height * scale));
    const outW = swap ? dh : dw;
    const outH = swap ? dw : dh;
    const canvas = new OffscreenCanvas(outW, outH);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.save();
    switch (orientation) {
      case 2:
        ctx.translate(outW, 0);
        ctx.scale(-1, 1);
        break;
      case 3:
        ctx.translate(outW, outH);
        ctx.rotate(Math.PI);
        break;
      case 4:
        ctx.translate(0, outH);
        ctx.scale(1, -1);
        break;
      case 5:
        ctx.rotate(0.5 * Math.PI);
        ctx.scale(1, -1);
        break;
      case 6:
        ctx.translate(outW, 0);
        ctx.rotate(0.5 * Math.PI);
        break;
      case 7:
        ctx.translate(outW, outH);
        ctx.rotate(0.5 * Math.PI);
        ctx.scale(1, -1);
        break;
      case 8:
        ctx.translate(0, outH);
        ctx.rotate(-0.5 * Math.PI);
        break;
    }
    ctx.drawImage(bmp, 0, 0, dw, dh);
    ctx.restore();

    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    const buf = await blob.arrayBuffer();
    return { width: outW, height: outH, buffer: buf };
  } catch {
    return null;
  }
}

async function decodeCandidateBlob(
  slice: Uint8Array,
  info: JpegHeaderInfo,
  tiffOrientation: number,
  priorityBonus = 0
): Promise<DecodedCandidate | null> {
  if (!info.displayable) return null;
  try {
    const copy = new Uint8Array(slice.byteLength);
    copy.set(slice);
    const blob = new Blob([copy.buffer], { type: 'image/jpeg' });
    if (typeof createImageBitmap !== 'function') return null;

    const jpegMeta = extractExifFromJpeg(slice);
    const effectiveOrientation =
      jpegMeta.orientation !== 1 ? jpegMeta.orientation : tiffOrientation;

    // Decode raw without browser auto-rotation so we control orientation deterministically
    const bmp = await createImageBitmap(blob, { imageOrientation: 'none' }).catch(() =>
      createImageBitmap(blob)
    );
    const w = bmp.width;
    const h = bmp.height;
    if (w < 160 || h < 120) {
      bmp.close();
      return null;
    }

    const q = evaluateImageQuality(bmp);
    if (!q.valid) {
      bmp.close();
      return null;
    }

    let finalW = w;
    let finalH = h;
    let finalBuf: ArrayBuffer = copy.buffer;
    let rotate90: 0 | 1 | 2 | 3 = 0;

    if (effectiveOrientation !== 1) {
      const baked = await bakeOrientedJpeg(bmp, effectiveOrientation);
      if (baked) {
        finalW = baked.width;
        finalH = baked.height;
        finalBuf = baked.buffer;
      } else {
        rotate90 = orientationToRotate90(effectiveOrientation);
      }
    }

    bmp.close();

    // Favor larger clean sRGB previews with JFIF/EXIF headers, penalize Adobe transform=0
    const resBonus = Math.min(45, Math.sqrt((w * h) / 1000000) * 14);
    const headerBonus = (info.hasJfifOrExif ? 30 : 0) + (info.isAdobeRgbTransform0 ? -65 : 0);
    return {
      width: finalW,
      height: finalH,
      buffer: finalBuf,
      score: q.score + resBonus + headerBonus + priorityBonus,
      rotate90,
    };
  } catch {
    return null;
  }
}

async function decodeUncompressedRgbPreview(
  file: File,
  preview: UncompressedRgbPreview,
  tiffOrientation: number
): Promise<{ width: number; height: number; buffer: ArrayBuffer; rotate90: 0 | 1 | 2 | 3 } | null> {
  if (typeof OffscreenCanvas === 'undefined') return null;
  try {
    const rgba = new Uint8ClampedArray(preview.width * preview.height * 4);
    let dstRow = 0;
    for (let s = 0; s < preview.stripOffsets.length; s++) {
      const off = preview.stripOffsets[s];
      const len = preview.stripByteCounts[s];
      if (off + len > file.size) return null;
      const buf = await file.slice(off, off + len).arrayBuffer();
      const rgb = new Uint8Array(buf);
      const stripRows = Math.min(preview.rowsPerStrip, preview.height - dstRow);
      let srcIdx = 0;
      for (let r = 0; r < stripRows; r++) {
        let dstIdx = (dstRow + r) * preview.width * 4;
        for (let c = 0; c < preview.width; c++) {
          rgba[dstIdx++] = rgb[srcIdx++];
          rgba[dstIdx++] = rgb[srcIdx++];
          rgba[dstIdx++] = rgb[srcIdx++];
          rgba[dstIdx++] = 255;
        }
      }
      dstRow += stripRows;
    }

    const imgData = new ImageData(rgba, preview.width, preview.height);
    const bmp = await createImageBitmap(imgData);
    const q = evaluateImageQuality(bmp);
    if (!q.valid) {
      bmp.close();
      return null;
    }
    const baked = await bakeOrientedJpeg(bmp, tiffOrientation);
    bmp.close();
    if (baked) {
      return { width: baked.width, height: baked.height, buffer: baked.buffer, rotate90: 0 };
    }
    const canvas = new OffscreenCanvas(preview.width, preview.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.putImageData(imgData, 0, 0);
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
    return {
      width: preview.width,
      height: preview.height,
      buffer: await blob.arrayBuffer(),
      rotate90: orientationToRotate90(tiffOrientation),
    };
  } catch {
    return null;
  }
}

async function processRawFile(req: RawWorkerRequest): Promise<RawWorkerResponse> {
  const t0 = performance.now();
  const { id, file } = req;
  const ext = (file.name.split('.').pop() || 'RAW').toUpperCase();

  try {
    // FAST PATH 1: Read first 512 KB header (zero-copy File.slice)
    const headSize = Math.min(file.size, 524288);
    const headBuf = await file.slice(0, headSize).arrayBuffer();
    const headBytes = new Uint8Array(headBuf);
    const headView = new DataView(headBuf);

    // 1A. Fujifilm .RAF — instant direct offset jump
    if (headBytes.length > 0x60 && readAscii(headBytes, 0, 15) === 'FUJIFILMCCD-RAW') {
      const jOff = headView.getUint32(0x54, false);
      const jLen = headView.getUint32(0x58, false);
      if (jOff > 0 && jLen > 4096 && jOff + jLen <= file.size) {
        const jBuf = await file.slice(jOff, jOff + jLen).arrayBuffer();
        const jBytes = new Uint8Array(jBuf);
        const info = inspectJpegHeader(jBytes, 0);
        const jpegExif = extractExifFromJpeg(jBytes);
        const decoded = await decodeCandidateBlob(jBytes, info, jpegExif.orientation, 120);
        if (decoded) {
          return {
            id,
            ok: true,
            jpegBuffer: decoded.buffer,
            width: decoded.width,
            height: decoded.height,
            format: ext,
            orientation: jpegExif.orientation,
            rotate90: decoded.rotate90,
            mode: 'raf-jpeg',
            exif: jpegExif.exif,
            elapsedMs: Math.round(performance.now() - t0),
          };
        }
      }
    }

    // 1B. TIFF/IFD/SubIFD direct pointer jump (ARW, CR2, NEF, DNG, DxO PureRAW Linear DNG, ORF, RW2)
    const tiff = parseTiffHeader(headBytes, 0);
    let bestResult: { decoded: DecodedCandidate; exif: RawWorkerResponse['exif']; mode: RawWorkerResponse['mode'] } | null = null;

    if (tiff.jpegRanges.length > 0) {
      const sorted = [...tiff.jpegRanges].sort((a, b) => b.priority - a.priority || b.length - a.length);
      for (const r of sorted.slice(0, 5)) {
        if (r.offset >= 0 && r.offset + r.length <= file.size) {
          const jBuf = await file.slice(r.offset, r.offset + r.length).arrayBuffer();
          const jBytes = new Uint8Array(jBuf);
          const info = inspectJpegHeader(jBytes, 0);
          if (!info.displayable) continue;
          const decoded = await decodeCandidateBlob(jBytes, info, tiff.orientation, r.priority * 0.5);
          if (decoded) {
            const jMeta = extractExifFromJpeg(jBytes);
            const mergedExif =
              !tiff.exif.camera || !tiff.exif.iso ? { ...jMeta.exif, ...tiff.exif } : tiff.exif;
            if (!bestResult || decoded.score > bestResult.decoded.score) {
              bestResult = { decoded, exif: mergedExif, mode: 'tiff-ifd-jpeg' };
            }
          }
        }
      }
      if (bestResult && bestResult.decoded.score >= 120) {
        return {
          id,
          ok: true,
          jpegBuffer: bestResult.decoded.buffer,
          width: bestResult.decoded.width,
          height: bestResult.decoded.height,
          format: ext,
          orientation: tiff.orientation,
          rotate90: bestResult.decoded.rotate90,
          mode: bestResult.mode,
          exif: bestResult.exif,
          elapsedMs: Math.round(performance.now() - t0),
        };
      }
    }

    // 1C. DxO PureRAW / DNG uncompressed 8-bit RGB preview strip (guaranteed clean sRGB!)
    if (tiff.rgbPreviews.length > 0 && !bestResult) {
      const largestRgb = [...tiff.rgbPreviews].sort((a, b) => b.width * b.height - a.width * a.height)[0];
      const decodedRgb = await decodeUncompressedRgbPreview(file, largestRgb, tiff.orientation);
      if (decodedRgb) {
        return {
          id,
          ok: true,
          jpegBuffer: decodedRgb.buffer,
          width: decodedRgb.width,
          height: decodedRgb.height,
          format: ext,
          orientation: tiff.orientation,
          rotate90: decodedRgb.rotate90,
          mode: 'dng-rgb-strip',
          exif: tiff.exif,
          elapsedMs: Math.round(performance.now() - t0),
        };
      }
    }

    // FAST PATH 2: Scan first 16 MB using SIMD indexOf(0xFF) + strict header validation + pixel scoring
    const window1 = Math.min(file.size, 16 * 1024 * 1024);
    const w1Buf = await file.slice(0, window1).arrayBuffer();
    const w1Bytes = new Uint8Array(w1Buf);
    let candidates = scanJpegsFast(w1Bytes, w1Bytes.length);
    let sourceBytes = w1Bytes;

    // Only expand scan if we didn't find a clean JFIF/EXIF preview >= 64KB
    const hasCleanPreview = candidates.some((c) => c.info.hasJfifOrExif && c.length >= 65536);
    if (!hasCleanPreview && file.size > window1) {
      const fullLimit = Math.min(file.size, 96 * 1024 * 1024);
      const fullBuf = await file.slice(0, fullLimit).arrayBuffer();
      sourceBytes = new Uint8Array(fullBuf);
      candidates = scanJpegsFast(sourceBytes, sourceBytes.length);
    }

    // Prioritize JFIF/EXIF non-Adobe-RGB streams first, then larger sizes
    candidates.sort((a, b) => {
      const pa = (a.info.hasJfifOrExif ? 1 : 0) - (a.info.isAdobeRgbTransform0 ? 2 : 0);
      const pb = (b.info.hasJfifOrExif ? 1 : 0) - (b.info.isAdobeRgbTransform0 ? 2 : 0);
      if (pb !== pa) return pb - pa;
      return b.length - a.length;
    });

    for (const c of candidates.slice(0, 8)) {
      const slice = sourceBytes.subarray(c.offset, c.offset + c.length);
      const decoded = await decodeCandidateBlob(slice, c.info, tiff.orientation, 0);
      if (decoded) {
        const jMeta = extractExifFromJpeg(slice);
        const mergedExif =
          !tiff.exif.camera || !tiff.exif.iso ? { ...jMeta.exif, ...tiff.exif } : tiff.exif;
        if (!bestResult || decoded.score > bestResult.decoded.score) {
          bestResult = { decoded, exif: mergedExif, mode: 'scanned-jpeg' };
        }
      }
    }

    if (bestResult) {
      return {
        id,
        ok: true,
        jpegBuffer: bestResult.decoded.buffer,
        width: bestResult.decoded.width,
        height: bestResult.decoded.height,
        format: ext,
        orientation: tiff.orientation,
        rotate90: bestResult.decoded.rotate90,
        mode: bestResult.mode,
        exif: bestResult.exif,
        elapsedMs: Math.round(performance.now() - t0),
      };
    }

    // Last resort: uncompressed RGB preview even if small
    if (tiff.rgbPreviews.length > 0) {
      const largestRgb = [...tiff.rgbPreviews].sort((a, b) => b.width * b.height - a.width * a.height)[0];
      const decodedRgb = await decodeUncompressedRgbPreview(file, largestRgb, tiff.orientation);
      if (decodedRgb) {
        return {
          id,
          ok: true,
          jpegBuffer: decodedRgb.buffer,
          width: decodedRgb.width,
          height: decodedRgb.height,
          format: ext,
          orientation: tiff.orientation,
          rotate90: decodedRgb.rotate90,
          mode: 'dng-rgb-strip',
          exif: tiff.exif,
          elapsedMs: Math.round(performance.now() - t0),
        };
      }
    }

    return {
      id,
      ok: false,
      error: `No clean sRGB preview found in ${file.name} (Linear/CFA DNG requires full LibRaw demosaic).`,
      elapsedMs: Math.round(performance.now() - t0),
    };
  } catch (err) {
    return {
      id,
      ok: false,
      error: err instanceof Error ? err.message : `Failed reading ${file.name}`,
      elapsedMs: Math.round(performance.now() - t0),
    };
  }
}

self.onmessage = async (event: MessageEvent<RawWorkerRequest>) => {
  const res = await processRawFile(event.data);
  if (res.jpegBuffer) {
    (self as unknown as Worker).postMessage(res, [res.jpegBuffer]);
  } else {
    (self as unknown as Worker).postMessage(res);
  }
};
