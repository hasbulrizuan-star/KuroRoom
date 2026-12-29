import {
  Adjustments,
  CopySelectionState,
  CurvePoint,
  HSLBandKey,
  MaskLocalAdjustments,
  ToneCurve,
} from './types';

export const HSL_BANDS: HSLBandKey[] = [
  'red',
  'orange',
  'yellow',
  'green',
  'aqua',
  'blue',
  'purple',
  'magenta',
];

export const HSL_HUE_CENTERS: Record<HSLBandKey, number> = {
  red: 0,
  orange: 30,
  yellow: 60,
  green: 120,
  aqua: 180,
  blue: 225,
  purple: 275,
  magenta: 325,
};

export function createDefaultCurve(): CurvePoint[] {
  return [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ];
}

export function createDefaultToneCurve(): ToneCurve {
  return {
    master: createDefaultCurve(),
    red: createDefaultCurve(),
    green: createDefaultCurve(),
    blue: createDefaultCurve(),
  };
}

export function createDefaultMaskAdjustments(): MaskLocalAdjustments {
  return {
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    warmth: 0,
    tint: 0,
    vibrance: 0,
    saturation: 0,
    texture: 0,
    clarity: 0,
    dehaze: 0,
    sharpen: 0,
  };
}

export function createDefaultAdjustments(): Adjustments {
  return {
    profileId: 'natural',
    profileStrength: 100,
    lutId: null,
    lutStrength: 100,
    exposure: 0,
    contrast: 0,
    highlights: 0,
    shadows: 0,
    whites: 0,
    blacks: 0,
    toneCurve: createDefaultToneCurve(),
    temperature: 5500,
    warmth: 0,
    tint: 0,
    vibrance: 0,
    saturation: 0,
    bw: false,
    hsl: {
      red: { hue: 0, sat: 0, luma: 0 },
      orange: { hue: 0, sat: 0, luma: 0 },
      yellow: { hue: 0, sat: 0, luma: 0 },
      green: { hue: 0, sat: 0, luma: 0 },
      aqua: { hue: 0, sat: 0, luma: 0 },
      blue: { hue: 0, sat: 0, luma: 0 },
      purple: { hue: 0, sat: 0, luma: 0 },
      magenta: { hue: 0, sat: 0, luma: 0 },
    },
    grading: {
      shadows: { hue: 0, sat: 0, luma: 0 },
      midtones: { hue: 0, sat: 0, luma: 0 },
      highlights: { hue: 0, sat: 0, luma: 0 },
      balance: 0,
    },
    texture: 0,
    clarity: 0,
    dehaze: 0,
    grainAmount: 0,
    grainSize: 38,
    halation: 0,
    bloom: 0,
    bokehAmount: 0,
    bokehFocusRadius: 38,
    vignetteAmount: 0,
    vignetteMidpoint: 52,
    vignetteFeather: 60,
    sharpenAmount: 0,
    sharpenRadius: 1.2,
    noiseReductionLuma: 0,
    noiseReductionColor: 0,
    lensDistortion: 0,
    chromaticAberration: 0,
    crop: {
      x: 0,
      y: 0,
      w: 1,
      h: 1,
      aspect: 'free',
      straighten: 0,
      rotate90: 0,
      flipH: false,
      flipV: false,
    },
    masks: [],
  };
}

export function cloneAdjustments(a: Adjustments): Adjustments {
  return {
    ...a,
    toneCurve: {
      master: a.toneCurve.master.map((p) => ({ ...p })),
      red: a.toneCurve.red.map((p) => ({ ...p })),
      green: a.toneCurve.green.map((p) => ({ ...p })),
      blue: a.toneCurve.blue.map((p) => ({ ...p })),
    },
    hsl: {
      red: { ...a.hsl.red },
      orange: { ...a.hsl.orange },
      yellow: { ...a.hsl.yellow },
      green: { ...a.hsl.green },
      aqua: { ...a.hsl.aqua },
      blue: { ...a.hsl.blue },
      purple: { ...a.hsl.purple },
      magenta: { ...a.hsl.magenta },
    },
    grading: {
      shadows: { ...a.grading.shadows },
      midtones: { ...a.grading.midtones },
      highlights: { ...a.grading.highlights },
      balance: a.grading.balance,
    },
    crop: { ...a.crop },
    masks: a.masks.map((m) => ({
      ...m,
      shape: {
        ...m.shape,
        brushStrokes: m.shape.brushStrokes
          ? m.shape.brushStrokes.map((s) => ({
              ...s,
              points: s.points.map((pt) => ({ ...pt })),
            }))
          : undefined,
      },
      adjustments: { ...m.adjustments },
      raster: m.raster ? new Uint8Array(m.raster) : undefined,
    })),
  };
}

export function isAdjustmentsDefault(a: Adjustments): boolean {
  if (a.profileId !== 'natural') return false;
  if (a.lutId) return false;
  if (
    Math.abs(a.exposure) > 0.005 ||
    Math.abs(a.contrast) > 0.2 ||
    Math.abs(a.highlights) > 0.2 ||
    Math.abs(a.shadows) > 0.2 ||
    Math.abs(a.whites) > 0.2 ||
    Math.abs(a.blacks) > 0.2 ||
    Math.abs(a.warmth) > 0.2 ||
    Math.abs(a.tint) > 0.2 ||
    Math.abs(a.vibrance) > 0.2 ||
    Math.abs(a.saturation) > 0.2 ||
    a.bw ||
    Math.abs(a.texture) > 0.2 ||
    Math.abs(a.clarity) > 0.2 ||
    Math.abs(a.dehaze) > 0.2 ||
    a.grainAmount > 0.2 ||
    a.halation > 0.2 ||
    a.bloom > 0.2 ||
    a.bokehAmount > 0.2 ||
    Math.abs(a.vignetteAmount) > 0.2 ||
    a.sharpenAmount > 0.2 ||
    a.noiseReductionLuma > 0.2 ||
    a.noiseReductionColor > 0.2 ||
    Math.abs(a.lensDistortion) > 0.2 ||
    Math.abs(a.chromaticAberration) > 0.2 ||
    a.crop.rotate90 !== 0 ||
    Math.abs(a.crop.straighten) > 0.1 ||
    a.crop.flipH ||
    a.crop.flipV ||
    a.crop.w < 0.999 ||
    a.crop.h < 0.999 ||
    a.masks.length > 0
  ) {
    return false;
  }
  for (const band of HSL_BANDS) {
    const h = a.hsl[band];
    if (Math.abs(h.hue) > 0.2 || Math.abs(h.sat) > 0.2 || Math.abs(h.luma) > 0.2) return false;
  }
  if (
    a.grading.shadows.sat > 0.5 ||
    a.grading.midtones.sat > 0.5 ||
    a.grading.highlights.sat > 0.5 ||
    Math.abs(a.grading.shadows.luma) > 0.5 ||
    Math.abs(a.grading.midtones.luma) > 0.5 ||
    Math.abs(a.grading.highlights.luma) > 0.5
  ) {
    return false;
  }
  return true;
}

export function hasAnyEdits(a: Adjustments): boolean {
  if (a.profileId !== 'natural' || a.lutId) return true;
  if (
    Math.abs(a.exposure) > 0.005 ||
    Math.abs(a.contrast) > 0.2 ||
    Math.abs(a.highlights) > 0.2 ||
    Math.abs(a.shadows) > 0.2 ||
    Math.abs(a.whites) > 0.2 ||
    Math.abs(a.blacks) > 0.2 ||
    Math.abs(a.warmth) > 0.2 ||
    Math.abs(a.tint) > 0.2 ||
    Math.abs(a.vibrance) > 0.2 ||
    Math.abs(a.saturation) > 0.2 ||
    a.bw ||
    Math.abs(a.texture) > 0.2 ||
    Math.abs(a.clarity) > 0.2 ||
    Math.abs(a.dehaze) > 0.2 ||
    a.grainAmount > 0.2 ||
    a.halation > 0.2 ||
    a.bloom > 0.2 ||
    a.bokehAmount > 0.2 ||
    Math.abs(a.vignetteAmount) > 0.2 ||
    a.sharpenAmount > 0.2 ||
    a.noiseReductionLuma > 0.2 ||
    a.noiseReductionColor > 0.2 ||
    Math.abs(a.lensDistortion) > 0.2 ||
    Math.abs(a.chromaticAberration) > 0.2 ||
    a.crop.rotate90 !== 0 ||
    Math.abs(a.crop.straighten) > 0.1 ||
    a.crop.flipH ||
    a.crop.flipV ||
    a.crop.w < 0.999 ||
    a.crop.h < 0.999 ||
    a.masks.length > 0
  ) {
    return true;
  }
  for (const band of HSL_BANDS) {
    const h = a.hsl[band];
    if (Math.abs(h.hue) > 0.2 || Math.abs(h.sat) > 0.2 || Math.abs(h.luma) > 0.2) return true;
  }
  if (
    a.grading.shadows.sat > 0.5 ||
    a.grading.midtones.sat > 0.5 ||
    a.grading.highlights.sat > 0.5 ||
    Math.abs(a.grading.shadows.luma) > 0.5 ||
    Math.abs(a.grading.midtones.luma) > 0.5 ||
    Math.abs(a.grading.highlights.luma) > 0.5
  ) {
    return true;
  }
  const tc = a.toneCurve;
  if (
    tc.master.length > 2 ||
    tc.red.length > 2 ||
    tc.green.length > 2 ||
    tc.blue.length > 2 ||
    tc.master[0].y > 0.005 ||
    tc.master[tc.master.length - 1].y < 0.995
  ) {
    return true;
  }
  return false;
}

// ---------- Color Space Conversions (Exact Rec.709 / sRGB Linear) ----------

export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

export function linearToSrgb(c: number): number {
  const v = Math.max(0, c);
  return v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1.0 / 2.4) - 0.055;
}

export function linearLuma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function warmthToKelvin(warmth: number): number {
  // -100 => ~2800K cooler fix / warmer display mapping, 0 => 5500K, +100 => 9000K
  return Math.round(clamp(5500 + warmth * 35, 2000, 12000));
}

export function kelvinToWarmth(kelvin: number): number {
  return Math.round(clamp((kelvin - 5500) / 35, -100, 100));
}

// ---------- Strictly Monotonic, C1-Smooth, Zone-Isolated Linear-Light Tone Pipeline ----------

/**
 * Evaluates strictly monotonic (f'(l) > 0 everywhere) zone-isolated luminance curve.
 * Mirrors the WebGL2 GLSL shader and Rust WGSL/rayon pipeline bit-for-math:
 * - Shadows isolated to [0, 0.19] linear
 * - Midtones [0.19, 0.36] linear 100% untouched by Highlights & Shadows
 * - Highlights isolated to (0.36, inf) linear
 * - Blacks isolated to [0, 0.08] linear (+ optional capped toe lift for matte positive blacks)
 * - Whites isolated to (0.52, inf) linear
 */
export function evalMonotonicLuma(
  lIn: number,
  shadowsNorm: number, // -1..1
  highlightsNorm: number, // -1..1
  blacksNorm: number, // -1..1
  whitesNorm: number // -1..1
): number {
  let l = Math.max(0, lIn);

  // 1. Shadows [0, 0.19] linear
  if (Math.abs(shadowsNorm) > 1e-4 && l < 0.19) {
    const u = l / 0.19;
    const oneMinus = 1 - u;
    const k = shadowsNorm >= 0 ? shadowsNorm * 1.75 : shadowsNorm * 0.85;
    const uOut = u + k * u * oneMinus * oneMinus;
    l = Math.max(0, uOut) * 0.19;
  }

  // 2. Midtones [0.19, 0.36] untouched by Highlights & Shadows

  // 3. Highlights (0.36, inf) linear
  if (Math.abs(highlightsNorm) > 1e-4 && l > 0.36) {
    const d = l - 0.36;
    if (highlightsNorm < 0) {
      const rec = -highlightsNorm;
      l = 0.36 + d / (1 + rec * 1.85 * d);
    } else {
      l = 0.36 + d * (1 + highlightsNorm * 1.15 * (d / (d + 0.35)));
    }
  }

  // 4. Blacks [0, 0.08] linear
  if (Math.abs(blacksNorm) > 1e-4 && l < 0.08) {
    const u = l / 0.08;
    const oneMinus = 1 - u;
    const k = blacksNorm >= 0 ? blacksNorm * 0.92 : blacksNorm * 0.92;
    let uOut = u + k * u * oneMinus * oneMinus;
    if (blacksNorm > 0) {
      // Subtle capped matte toe lift preserving strict monotonicity
      const toe = blacksNorm * 0.028;
      uOut = toe / 0.08 + uOut * (1 - toe / 0.08);
    }
    l = Math.max(0, uOut) * 0.08;
  }

  // 5. Whites (0.52, inf) linear
  if (Math.abs(whitesNorm) > 1e-4 && l > 0.52) {
    const d = l - 0.52;
    if (whitesNorm < 0) {
      const rec = -whitesNorm;
      l = 0.52 + d / (1 + rec * 1.65 * d);
    } else {
      l = 0.52 + d * (1 + whitesNorm * 1.25 * (d / (d + 0.28)));
    }
  }

  return Math.max(0, l);
}

/**
 * Generates a 256-entry strictly monotonic cubic Hermite (Fritsch-Carlson) LUT
 * for any Tone Curve channel so curves never overshoot or invert tones.
 */
export function buildToneCurveLUT(points: CurvePoint[]): Float32Array {
  const lut = new Float32Array(256);
  const sorted = [...points]
    .map((p) => ({ x: clamp(p.x, 0, 1), y: clamp(p.y, 0, 1) }))
    .sort((a, b) => a.x - b.x);

  if (sorted.length === 0) {
    for (let i = 0; i < 256; i++) lut[i] = i / 255;
    return lut;
  }
  if (sorted.length === 1) {
    lut.fill(sorted[0].y);
    return lut;
  }

  // Deduplicate very close x positions
  const pts: CurvePoint[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i].x - pts[pts.length - 1].x > 0.004) {
      pts.push(sorted[i]);
    }
  }
  const n = pts.length;
  const dx: number[] = [];
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const d = Math.max(1e-5, pts[i + 1].x - pts[i].x);
    dx.push(d);
    m.push((pts[i + 1].y - pts[i].y) / d);
  }
  const tangents = new Array<number>(n).fill(0);
  tangents[0] = m[0];
  tangents[n - 1] = m[n - 1];
  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (m[i - 1] + m[i]) * 0.5;
    }
  }
  for (let i = 0; i < n - 1; i++) {
    if (Math.abs(m[i]) < 1e-6) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const a = tangents[i] / m[i];
      const b = tangents[i + 1] / m[i];
      const s = a * a + b * b;
      if (s > 9) {
        const t = 3 / Math.sqrt(s);
        tangents[i] = t * a * m[i];
        tangents[i + 1] = t * b * m[i];
      }
    }
  }

  for (let k = 0; k < 256; k++) {
    const x = k / 255;
    if (x <= pts[0].x) {
      lut[k] = pts[0].y;
      continue;
    }
    if (x >= pts[n - 1].x) {
      lut[k] = pts[n - 1].y;
      continue;
    }
    let idx = 0;
    while (idx < n - 2 && x > pts[idx + 1].x) idx++;
    const h = dx[idx];
    const t = (x - pts[idx].x) / h;
    const t2 = t * t;
    const t3 = t2 * t;
    const h00 = 2 * t3 - 3 * t2 + 1;
    const h10 = t3 - 2 * t2 + t;
    const h01 = -2 * t3 + 3 * t2;
    const h11 = t3 - t2;
    lut[k] = clamp(
      h00 * pts[idx].y + h10 * h * tangents[idx] + h01 * pts[idx + 1].y + h11 * h * tangents[idx + 1],
      0,
      1
    );
  }
  return lut;
}

export function applyMonotonicRGB(
  r: number,
  g: number,
  b: number,
  exposureGain: number,
  shadowsNorm: number,
  highlightsNorm: number,
  blacksNorm: number,
  whitesNorm: number,
  contrastNorm: number
): [number, number, number] {
  // Exposure in linear light
  let lr = r * exposureGain;
  let lg = g * exposureGain;
  let lb = b * exposureGain;

  const prePeak = Math.max(lr, lg, lb);
  const l = Math.max(1e-6, linearLuma(lr, lg, lb));

  let lOut = evalMonotonicLuma(l, shadowsNorm, highlightsNorm, blacksNorm, whitesNorm);

  // Gentle linear-light pivot contrast around 0.18 middle grey (strictly monotonic)
  if (Math.abs(contrastNorm) > 1e-4) {
    const p = Math.pow(2, contrastNorm * 0.65);
    const pivot = 0.18;
    const ratio = lOut / pivot;
    lOut = pivot * Math.pow(Math.max(1e-6, ratio), p);
  }

  const scale = lOut / l;
  lr *= scale;
  lg *= scale;
  lb *= scale;

  // Only gently desaturate truly clipped HDR channel spikes (prePeak > 1.0 && l > 0.52, max 0.28)
  if (prePeak > 1.0 && lOut > 0.52) {
    const desatAmt = Math.min(0.28, (prePeak - 1.0) * 0.22 * Math.min(1, (lOut - 0.52) / 0.45));
    lr = lr + (lOut - lr) * desatAmt;
    lg = lg + (lOut - lg) * desatAmt;
    lb = lb + (lOut - lb) * desatAmt;
  }

  return [Math.max(0, lr), Math.max(0, lg), Math.max(0, lb)];
}

// ---------- Selective Copy / Paste Application ----------

export const DEFAULT_COPY_SELECTION: CopySelectionState = {
  filmLut: true,
  exposure: true,
  tone: true,
  toneCurve: true,
  whiteBalance: true,
  color: true,
  effects: true,
  detail: true,
  optics: true,
  crop: false,
  masks: false,
};

export const COPY_PRESETS: Record<string, CopySelectionState> = {
  all: {
    filmLut: true,
    exposure: true,
    tone: true,
    toneCurve: true,
    whiteBalance: true,
    color: true,
    effects: true,
    detail: true,
    optics: true,
    crop: true,
    masks: true,
  },
  look: {
    filmLut: true,
    exposure: false,
    tone: false,
    toneCurve: true,
    whiteBalance: false,
    color: true,
    effects: true,
    detail: false,
    optics: false,
    crop: false,
    masks: false,
  },
  tone: {
    filmLut: false,
    exposure: true,
    tone: true,
    toneCurve: true,
    whiteBalance: false,
    color: false,
    effects: false,
    detail: false,
    optics: false,
    crop: false,
    masks: false,
  },
  wb: {
    filmLut: false,
    exposure: false,
    tone: false,
    toneCurve: false,
    whiteBalance: true,
    color: false,
    effects: false,
    detail: false,
    optics: false,
    crop: false,
    masks: false,
  },
  none: {
    filmLut: false,
    exposure: false,
    tone: false,
    toneCurve: false,
    whiteBalance: false,
    color: false,
    effects: false,
    detail: false,
    optics: false,
    crop: false,
    masks: false,
  },
};

export function summarizeCopySelection(sel: CopySelectionState): string {
  const labels: Array<[keyof CopySelectionState, string]> = [
    ['filmLut', 'Film & LUT'],
    ['exposure', 'Exposure'],
    ['tone', 'Tone'],
    ['toneCurve', 'Tone curve'],
    ['whiteBalance', 'WB'],
    ['color', 'Color'],
    ['effects', 'Effects'],
    ['detail', 'Detail'],
    ['optics', 'Optics'],
    ['crop', 'Crop'],
    ['masks', 'Masks'],
  ];
  const active = labels.filter(([k]) => sel[k]).map(([, label]) => label);
  if (active.length === 0) return 'Nothing selected';
  if (active.length === 11) return 'All 11 sections';
  if (active.length <= 4) return active.join(' · ');
  return `${active.slice(0, 3).join(' · ')} +${active.length - 3}`;
}

export function applySelectiveCopy(
  target: Adjustments,
  source: Adjustments,
  sel: CopySelectionState
): Adjustments {
  const out = cloneAdjustments(target);
  if (sel.filmLut) {
    out.profileId = source.profileId;
    out.profileStrength = source.profileStrength;
    out.lutId = source.lutId;
    out.lutStrength = source.lutStrength;
  }
  if (sel.exposure) {
    out.exposure = source.exposure;
  }
  if (sel.tone) {
    out.contrast = source.contrast;
    out.highlights = source.highlights;
    out.shadows = source.shadows;
    out.whites = source.whites;
    out.blacks = source.blacks;
  }
  if (sel.toneCurve) {
    out.toneCurve = {
      master: source.toneCurve.master.map((p) => ({ ...p })),
      red: source.toneCurve.red.map((p) => ({ ...p })),
      green: source.toneCurve.green.map((p) => ({ ...p })),
      blue: source.toneCurve.blue.map((p) => ({ ...p })),
    };
  }
  if (sel.whiteBalance) {
    out.temperature = source.temperature;
    out.warmth = source.warmth;
    out.tint = source.tint;
  }
  if (sel.color) {
    out.vibrance = source.vibrance;
    out.saturation = source.saturation;
    out.bw = source.bw;
    for (const band of HSL_BANDS) {
      out.hsl[band] = { ...source.hsl[band] };
    }
    out.grading = {
      shadows: { ...source.grading.shadows },
      midtones: { ...source.grading.midtones },
      highlights: { ...source.grading.highlights },
      balance: source.grading.balance,
    };
  }
  if (sel.effects) {
    out.texture = source.texture;
    out.clarity = source.clarity;
    out.dehaze = source.dehaze;
    out.grainAmount = source.grainAmount;
    out.grainSize = source.grainSize;
    out.halation = source.halation;
    out.bloom = source.bloom;
    out.bokehAmount = source.bokehAmount;
    out.bokehFocusRadius = source.bokehFocusRadius;
    out.vignetteAmount = source.vignetteAmount;
    out.vignetteMidpoint = source.vignetteMidpoint;
    out.vignetteFeather = source.vignetteFeather;
  }
  if (sel.detail) {
    out.sharpenAmount = source.sharpenAmount;
    out.sharpenRadius = source.sharpenRadius;
    out.noiseReductionLuma = source.noiseReductionLuma;
    out.noiseReductionColor = source.noiseReductionColor;
  }
  if (sel.optics) {
    out.lensDistortion = source.lensDistortion;
    out.chromaticAberration = source.chromaticAberration;
  }
  if (sel.crop) {
    out.crop = { ...source.crop };
  }
  if (sel.masks) {
    out.masks = source.masks.map((m) => ({
      ...m,
      id: `${m.id}_${Math.random().toString(36).slice(2, 6)}`,
      shape: {
        ...m.shape,
        brushStrokes: m.shape.brushStrokes
          ? m.shape.brushStrokes.map((s) => ({
              ...s,
              points: s.points.map((p) => ({ ...p })),
            }))
          : undefined,
      },
      adjustments: { ...m.adjustments },
      raster: m.raster ? new Uint8Array(m.raster) : undefined,
    }));
  }
  return out;
}
