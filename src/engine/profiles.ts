import { CustomLut, FilmProfileId, GradingPreset, MaskPreset } from './types';

export interface FilmProfileSpec {
  id: FilmProfileId;
  name: string;
  shortName: string;
  description: string;
  bw: boolean;
  contrast: number;
  sat: number;
  vibrance: number;
  warmth: number;
  tint: number;
  shadowTint: [number, number, number];
  highlightTint: [number, number, number];
  shoulder: number;
  toeLift: number;
  grain: number;
  halation: number;
}

export const FILM_PROFILES: FilmProfileSpec[] = [
  {
    id: 'natural',
    name: 'Natural / Off',
    shortName: 'Natural',
    description: 'Neutral linear-light rendering',
    bw: false,
    contrast: 0,
    sat: 0,
    vibrance: 0,
    warmth: 0,
    tint: 0,
    shadowTint: [0, 0, 0],
    highlightTint: [0, 0, 0],
    shoulder: 0,
    toeLift: 0,
    grain: 0,
    halation: 0,
  },
  {
    id: 'classic-chrome',
    name: 'Classic Chrome',
    shortName: 'Chrome',
    description: 'Muted saturation, cool shadows, crisp depth',
    bw: false,
    contrast: 18,
    sat: -24,
    vibrance: -6,
    warmth: 4,
    tint: -3,
    shadowTint: [-0.015, 0.008, 0.022],
    highlightTint: [0.015, 0.008, -0.012],
    shoulder: 0.25,
    toeLift: 0.012,
    grain: 12,
    halation: 0,
  },
  {
    id: 'velvia-50',
    name: 'Velvia 50',
    shortName: 'Velvia',
    description: 'Vivid slide transparency, rich greens and blues',
    bw: false,
    contrast: 26,
    sat: 34,
    vibrance: 22,
    warmth: 6,
    tint: 4,
    shadowTint: [-0.01, -0.008, 0.018],
    highlightTint: [0.012, 0.004, -0.006],
    shoulder: 0.18,
    toeLift: -0.008,
    grain: 8,
    halation: 0,
  },
  {
    id: 'portra-400',
    name: 'Portra 400',
    shortName: 'Portra',
    description: 'Warm natural skin, lifted pastel highlights',
    bw: false,
    contrast: 6,
    sat: -8,
    vibrance: 10,
    warmth: 11,
    tint: 3,
    shadowTint: [0.008, 0.01, -0.004],
    highlightTint: [0.022, 0.012, -0.012],
    shoulder: 0.35,
    toeLift: 0.024,
    grain: 16,
    halation: 4,
  },
  {
    id: 'kodak-gold-200',
    name: 'Kodak Gold 200',
    shortName: 'Gold 200',
    description: 'Amber daylight warmth and golden midtones',
    bw: false,
    contrast: 14,
    sat: 14,
    vibrance: 12,
    warmth: 20,
    tint: -2,
    shadowTint: [0.016, 0.006, -0.018],
    highlightTint: [0.032, 0.018, -0.024],
    shoulder: 0.28,
    toeLift: 0.018,
    grain: 20,
    halation: 6,
  },
  {
    id: 'cinestill-800t',
    name: 'CineStill 800T',
    shortName: '800T',
    description: 'Tungsten cinema stock, cyan shadows, red halation',
    bw: false,
    contrast: 20,
    sat: 8,
    vibrance: 14,
    warmth: -18,
    tint: -6,
    shadowTint: [-0.022, 0.014, 0.032],
    highlightTint: [0.028, 0.002, -0.01],
    shoulder: 0.3,
    toeLift: 0.016,
    grain: 28,
    halation: 26,
  },
  {
    id: 'acros-100-ii',
    name: 'Acros 100 II',
    shortName: 'Acros',
    description: 'Smooth micro-contrast orthopanchromatic monochrome',
    bw: true,
    contrast: 24,
    sat: -100,
    vibrance: 0,
    warmth: 0,
    tint: 0,
    shadowTint: [0, 0, 0],
    highlightTint: [0, 0, 0],
    shoulder: 0.32,
    toeLift: 0.006,
    grain: 12,
    halation: 0,
  },
  {
    id: 'tri-x-400',
    name: 'Tri-X 400',
    shortName: 'Tri-X',
    description: 'Gritty classic silver-gelatin monochrome punch',
    bw: true,
    contrast: 38,
    sat: -100,
    vibrance: 0,
    warmth: 0,
    tint: 0,
    shadowTint: [0, 0, 0],
    highlightTint: [0, 0, 0],
    shoulder: 0.15,
    toeLift: 0.028,
    grain: 38,
    halation: 0,
  },
  {
    id: 'nostalgic-negative',
    name: 'Nostalgic Negative',
    shortName: 'Nostalgic',
    description: 'Amber highlights with deep rich shadow tones',
    bw: false,
    contrast: 16,
    sat: -4,
    vibrance: 8,
    warmth: 18,
    tint: 5,
    shadowTint: [0.006, -0.004, -0.012],
    highlightTint: [0.038, 0.022, -0.028],
    shoulder: 0.38,
    toeLift: 0.015,
    grain: 18,
    halation: 10,
  },
];

export function getFilmProfile(id: FilmProfileId): FilmProfileSpec {
  return FILM_PROFILES.find((p) => p.id === id) || FILM_PROFILES[0];
}

export const WB_PRESETS = [
  { id: 'as-shot', label: 'As Shot', warmth: 0, tint: 0 },
  { id: 'daylight', label: 'Daylight', warmth: 2, tint: 0 },
  { id: 'cloudy', label: 'Cloudy', warmth: 16, tint: 4 },
  { id: 'shade', label: 'Shade', warmth: 28, tint: 6 },
  { id: 'tungsten', label: 'Tungsten', warmth: -36, tint: -2 },
  { id: 'fluorescent', label: 'Fluor', warmth: -14, tint: 18 },
];

export const DEFAULT_GRADING_PRESETS: GradingPreset[] = [
  {
    id: 'teal-orange',
    name: 'Teal & Amber',
    grading: {
      shadows: { hue: 198, sat: 28, luma: -4 },
      midtones: { hue: 34, sat: 12, luma: 2 },
      highlights: { hue: 40, sat: 22, luma: 4 },
      balance: -12,
    },
  },
  {
    id: 'cool-editorial',
    name: 'Cool Editorial',
    grading: {
      shadows: { hue: 215, sat: 20, luma: -6 },
      midtones: { hue: 210, sat: 6, luma: 0 },
      highlights: { hue: 50, sat: 8, luma: 2 },
      balance: 10,
    },
  },
  {
    id: 'warm-print',
    name: 'Warm Darkroom Print',
    grading: {
      shadows: { hue: 28, sat: 14, luma: -2 },
      midtones: { hue: 36, sat: 16, luma: 4 },
      highlights: { hue: 46, sat: 24, luma: 2 },
      balance: 20,
    },
  },
  {
    id: 'emerald-shadow',
    name: 'Emerald Shadows',
    grading: {
      shadows: { hue: 165, sat: 24, luma: -5 },
      midtones: { hue: 140, sat: 5, luma: 0 },
      highlights: { hue: 44, sat: 14, luma: 3 },
      balance: -8,
    },
  },
];

export const DEFAULT_MASK_PRESETS: MaskPreset[] = [
  {
    id: 'portrait-pop',
    name: 'Soft Skin Lift',
    adjustments: {
      exposure: 0.25,
      contrast: -6,
      highlights: -18,
      shadows: 14,
      whites: 0,
      blacks: 0,
      warmth: 6,
      tint: 2,
      vibrance: 8,
      saturation: 0,
      texture: -16,
      clarity: -10,
      dehaze: 0,
      sharpen: 10,
    },
  },
  {
    id: 'sky-recovery',
    name: 'Dramatic Sky',
    adjustments: {
      exposure: -0.45,
      contrast: 12,
      highlights: -48,
      shadows: 0,
      whites: -15,
      blacks: -8,
      warmth: -4,
      tint: 2,
      vibrance: 18,
      saturation: 6,
      texture: 8,
      clarity: 16,
      dehaze: 24,
      sharpen: 0,
    },
  },
  {
    id: 'deep-jacket',
    name: 'Rich Black Fabric',
    adjustments: {
      exposure: -0.25,
      contrast: 18,
      highlights: -10,
      shadows: -12,
      whites: 0,
      blacks: -32,
      warmth: 0,
      tint: 0,
      vibrance: 0,
      saturation: -12,
      texture: 18,
      clarity: 14,
      dehaze: 10,
      sharpen: 12,
    },
  },
  {
    id: 'eye-brighten',
    name: 'Crisp Eyes',
    adjustments: {
      exposure: 0.3,
      contrast: 14,
      highlights: 10,
      shadows: 16,
      whites: 18,
      blacks: -8,
      warmth: 0,
      tint: 0,
      vibrance: 16,
      saturation: 10,
      texture: 16,
      clarity: 24,
      dehaze: 0,
      sharpen: 28,
    },
  },
];

/**
 * Parses an Adobe/Resolve .cube 3D LUT file into a Float32Array.
 */
export function parseCubeLut(text: string, name: string): CustomLut {
  const lines = text.split(/\r?\n/);
  let size = 0;
  const values: number[] = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('TITLE')) continue;
    if (line.startsWith('LUT_3D_SIZE')) {
      const parts = line.split(/\s+/);
      size = parseInt(parts[1] || '0', 10);
      continue;
    }
    if (line.startsWith('DOMAIN_MIN') || line.startsWith('DOMAIN_MAX') || line.startsWith('LUT_1D_SIZE')) {
      continue;
    }
    const parts = line.split(/\s+/);
    if (parts.length >= 3) {
      const r = parseFloat(parts[0]);
      const g = parseFloat(parts[1]);
      const b = parseFloat(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        values.push(r, g, b);
      }
    }
  }

  if (size <= 0) {
    size = Math.round(Math.cbrt(values.length / 3));
  }
  const expected = size * size * size * 3;
  if (size < 2 || values.length < expected) {
    throw new Error('Invalid .cube 3D LUT file (expected LUT_3D_SIZE and RGB triplets).');
  }

  return {
    id: `lut_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: name.replace(/\.cube$/i, ''),
    size,
    data: new Float32Array(values.slice(0, expected)),
  };
}

export function sampleCubeLut(lut: CustomLut, r: number, g: number, b: number): [number, number, number] {
  const s = lut.size;
  const maxIdx = s - 1;
  const cr = Math.max(0, Math.min(1, r)) * maxIdx;
  const cg = Math.max(0, Math.min(1, g)) * maxIdx;
  const cb = Math.max(0, Math.min(1, b)) * maxIdx;

  const r0 = Math.floor(cr);
  const g0 = Math.floor(cg);
  const b0 = Math.floor(cb);
  const r1 = Math.min(maxIdx, r0 + 1);
  const g1 = Math.min(maxIdx, g0 + 1);
  const b1 = Math.min(maxIdx, b0 + 1);

  const dr = cr - r0;
  const dg = cg - g0;
  const db = cb - b0;

  const idx = (ri: number, gi: number, bi: number) => (bi * s * s + gi * s + ri) * 3;

  const c000 = idx(r0, g0, b0);
  const c100 = idx(r1, g0, b0);
  const c010 = idx(r0, g1, b0);
  const c110 = idx(r1, g1, b0);
  const c001 = idx(r0, g0, b1);
  const c101 = idx(r1, g0, b1);
  const c011 = idx(r0, g1, b1);
  const c111 = idx(r1, g1, b1);

  const d = lut.data;
  const out: [number, number, number] = [0, 0, 0];
  for (let ch = 0; ch < 3; ch++) {
    const x00 = d[c000 + ch] * (1 - dr) + d[c100 + ch] * dr;
    const x10 = d[c010 + ch] * (1 - dr) + d[c110 + ch] * dr;
    const x01 = d[c001 + ch] * (1 - dr) + d[c101 + ch] * dr;
    const x11 = d[c011 + ch] * (1 - dr) + d[c111 + ch] * dr;
    const y0 = x00 * (1 - dg) + x10 * dg;
    const y1 = x01 * (1 - dg) + x11 * dg;
    out[ch] = y0 * (1 - db) + y1 * db;
  }
  return out;
}
