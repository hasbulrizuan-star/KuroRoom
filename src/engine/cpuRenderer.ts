import { Adjustments, CustomLut } from './types';
import {
  applyMonotonicRGB,
  buildToneCurveLUT,
  clamp,
  linearLuma,
  linearToSrgb,
  srgbToLinear,
} from './toneMath';
import { getFilmProfile, sampleCubeLut } from './profiles';

function applyWBLinear(
  r: number,
  g: number,
  b: number,
  w: number,
  t: number
): [number, number, number] {
  const rGain = Math.max(0.25, 1.0 + w * 0.34 + t * 0.12);
  const gGain = Math.max(0.25, 1.0 - t * 0.22);
  const bGain = Math.max(0.25, 1.0 - w * 0.34 + t * 0.12);
  const norm = Math.max(0.2, 0.2126 * rGain + 0.7152 * gGain + 0.0722 * bGain);
  return [(r * rGain) / norm, (g * gGain) / norm, (b * bGain) / norm];
}

function wheelToRGB(hueDeg: number, satPct: number): [number, number, number] {
  const rad = (hueDeg * Math.PI) / 180;
  const s = satPct / 100;
  return [
    Math.cos(rad) * s,
    Math.cos(rad - (2 * Math.PI) / 3) * s,
    Math.cos(rad + (2 * Math.PI) / 3) * s,
  ];
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-5), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Exact matching CPU fallback renderer for full-resolution multi-threaded exports
 * (and live fallback when WebGL2 is unavailable).
 */
export function renderPixelsCPU(
  src: Uint8ClampedArray,
  dst: Uint8ClampedArray,
  width: number,
  height: number,
  adj: Adjustments,
  lut: CustomLut | null = null
): void {
  const prof = getFilmProfile(adj.profileId);
  const pStr = adj.profileId === 'natural' ? 0 : adj.profileStrength / 100;
  const expGain = Math.pow(2, adj.exposure);
  const shN = adj.shadows / 100;
  const hiN = adj.highlights / 100;
  const blN = adj.blacks / 100;
  const whN = adj.whites / 100;
  const conN = clamp(adj.contrast / 100 + (prof.contrast / 100) * pStr, -1.5, 1.5);
  const warmthN = adj.warmth / 100 + (prof.warmth / 100) * pStr;
  const tintN = adj.tint / 100 + (prof.tint / 100) * pStr;
  const satN = adj.saturation / 100 + (prof.sat / 100) * pStr;
  const vibN = adj.vibrance / 100 + (prof.vibrance / 100) * pStr;
  const dehazeN = adj.dehaze / 100;
  const vigAmt = adj.vignetteAmount / 100;
  const vigMid = adj.vignetteMidpoint / 100;
  const vigF = Math.max(0.1, (adj.vignetteFeather / 100) * 0.65);
  const grainAmt = Math.max(0, adj.grainAmount / 100 + (prof.grain / 100) * pStr);
  const isBW = adj.bw || (prof.bw && pStr > 0.5);

  const curveM = buildToneCurveLUT(adj.toneCurve.master);
  const curveR = buildToneCurveLUT(adj.toneCurve.red);
  const curveG = buildToneCurveLUT(adj.toneCurve.green);
  const curveB = buildToneCurveLUT(adj.toneCurve.blue);

  const shG = wheelToRGB(adj.grading.shadows.hue, adj.grading.shadows.sat);
  const mdG = wheelToRGB(adj.grading.midtones.hue, adj.grading.midtones.sat);
  const hiG = wheelToRGB(adj.grading.highlights.hue, adj.grading.highlights.sat);
  const bal = (adj.grading.balance / 100) * 0.22;
  const lutStr = adj.lutStrength / 100;

  const activeMasks = adj.masks.filter((m) => m.enabled && m.raster && m.rasterWidth && m.rasterHeight);

  for (let y = 0; y < height; y++) {
    const ny = (y + 0.5) / height;
    for (let x = 0; x < width; x++) {
      const nx = (x + 0.5) / width;
      const idx = (y * width + x) * 4;
      let sr = src[idx] / 255;
      let sg = src[idx + 1] / 255;
      let sb = src[idx + 2] / 255;

      if (Math.abs(dehazeN) > 0.001) {
        const d = dehazeN * 0.25;
        const denom = Math.max(0.35, 1 - 0.25 * d);
        sr = (sr - 0.12 * d) / denom;
        sg = (sg - 0.12 * d) / denom;
        sb = (sb - 0.12 * d) / denom;
      }

      let lr = srgbToLinear(clamp(sr, 0, 1));
      let lg = srgbToLinear(clamp(sg, 0, 1));
      let lb = srgbToLinear(clamp(sb, 0, 1));

      [lr, lg, lb] = applyWBLinear(lr, lg, lb, warmthN, tintN);
      [lr, lg, lb] = applyMonotonicRGB(lr, lg, lb, expGain, shN, hiN, blN, whN, conN);

      // Composite mask layers in linear light
      for (const m of activeMasks) {
        const mw = m.rasterWidth!;
        const mh = m.rasterHeight!;
        const mx = Math.min(mw - 1, Math.floor(nx * mw));
        const my = Math.min(mh - 1, Math.floor(ny * mh));
        let alpha = m.raster![my * mw + mx] / 255;
        if (m.invert) alpha = 1 - alpha;
        alpha *= m.opacity / 100;
        if (alpha <= 0.002) continue;

        let [mr, mg, mb] = applyWBLinear(lr, lg, lb, m.adjustments.warmth / 100, m.adjustments.tint / 100);
        [mr, mg, mb] = applyMonotonicRGB(
          mr,
          mg,
          mb,
          Math.pow(2, m.adjustments.exposure),
          m.adjustments.shadows / 100,
          m.adjustments.highlights / 100,
          m.adjustments.blacks / 100,
          m.adjustments.whites / 100,
          m.adjustments.contrast / 100
        );
        const ml = linearLuma(mr, mg, mb);
        const satF = Math.max(0, 1 + m.adjustments.saturation / 100 + m.adjustments.vibrance / 100 * 0.6);
        mr = Math.max(0, ml + (mr - ml) * satF);
        mg = Math.max(0, ml + (mg - ml) * satF);
        mb = Math.max(0, ml + (mb - ml) * satF);
        lr = lr + (mr - lr) * alpha;
        lg = lg + (mg - lg) * alpha;
        lb = lb + (mb - lb) * alpha;
      }

      if (pStr > 0.001) {
        const lp = linearLuma(lr, lg, lb);
        const sM = smoothstep(0.35, 0, lp);
        const hM = smoothstep(0.35, 0.95, lp);
        lr += (prof.shadowTint[0] * sM + prof.highlightTint[0] * hM) * pStr;
        lg += (prof.shadowTint[1] * sM + prof.highlightTint[1] * hM) * pStr;
        lb += (prof.shadowTint[2] * sM + prof.highlightTint[2] * hM) * pStr;
        if (prof.toeLift > 0.0001) {
          const lift = prof.toeLift * pStr;
          lr = lift + lr * (1 - lift * 0.5);
          lg = lift + lg * (1 - lift * 0.5);
          lb = lift + lb * (1 - lift * 0.5);
        }
        if (prof.shoulder > 0.001 && lp > 0.6) {
          const d = lp - 0.6;
          const comp = 0.6 + d / (1 + prof.shoulder * pStr * d * 0.9);
          const sc = comp / Math.max(1e-5, lp);
          lr *= sc;
          lg *= sc;
          lb *= sc;
        }
      }

      let r = clamp(linearToSrgb(lr), 0, 1);
      let g = clamp(linearToSrgb(lg), 0, 1);
      let b = clamp(linearToSrgb(lb), 0, 1);

      // Tone Curve LUT
      r = curveR[Math.round(curveM[Math.round(r * 255)] * 255)];
      g = curveG[Math.round(curveM[Math.round(g * 255)] * 255)];
      b = curveB[Math.round(curveM[Math.round(b * 255)] * 255)];

      // 3-way Grading
      const lc = linearLuma(r, g, b);
      const gSh = smoothstep(0.55 + bal, 0, lc);
      const gHi = smoothstep(0.45 + bal, 1, lc);
      const gMid = Math.max(0, 1 - Math.abs(lc - (0.5 + bal)) * 2.1);
      r += shG[0] * gSh * 0.24 + mdG[0] * gMid * 0.2 + hiG[0] * gHi * 0.24;
      g += shG[1] * gSh * 0.24 + mdG[1] * gMid * 0.2 + hiG[1] * gHi * 0.24;
      b += shG[2] * gSh * 0.24 + mdG[2] * gMid * 0.2 + hiG[2] * gHi * 0.24;

      const lumOff =
        ((adj.grading.shadows.luma / 100) * gSh +
          (adj.grading.midtones.luma / 100) * gMid +
          (adj.grading.highlights.luma / 100) * gHi) *
        0.14;
      r += lumOff;
      g += lumOff;
      b += lumOff;

      // Sat / Vibrance / BW
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      if (isBW) {
        const bwBlend = adj.bw ? 1 : pStr;
        r = r + (gray - r) * bwBlend;
        g = g + (gray - g) * bwBlend;
        b = b + (gray - b) * bwBlend;
      } else {
        const curSat = Math.max(r, g, b) - Math.min(r, g, b);
        const scale = Math.max(0, (1 + vibN * (1 - curSat) * 0.9) * Math.max(0, 1 + satN));
        r = gray + (r - gray) * scale;
        g = gray + (g - gray) * scale;
        b = gray + (b - gray) * scale;
      }

      if (lut && lutStr > 0.001) {
        const [lr2, lg2, lb2] = sampleCubeLut(lut, r, g, b);
        r = r + (lr2 - r) * lutStr;
        g = g + (lg2 - g) * lutStr;
        b = b + (lb2 - b) * lutStr;
      }

      if (grainAmt > 0.005) {
        const hash = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
        const n = hash - Math.floor(hash) - 0.5;
        r += n * grainAmt * 0.09;
        g += n * grainAmt * 0.09;
        b += n * grainAmt * 0.09;
      }

      if (Math.abs(vigAmt) > 0.002) {
        const d = Math.hypot(nx - 0.5, ny - 0.5);
        const vig = smoothstep(vigMid * 0.72, vigMid * 0.72 + vigF, d);
        const vm = Math.max(0, 1 + vigAmt * vig * 0.78);
        r *= vm;
        g *= vm;
        b *= vm;
      }

      dst[idx] = Math.round(clamp(r, 0, 1) * 255);
      dst[idx + 1] = Math.round(clamp(g, 0, 1) * 255);
      dst[idx + 2] = Math.round(clamp(b, 0, 1) * 255);
      dst[idx + 3] = 255;
    }
  }
}

/**
 * Computes live post-edit RGB & Luma histogram from a rendered WebGL2 or 2D canvas.
 */
export function computeCanvasHistogram(canvas: HTMLCanvasElement): {
  r: Uint32Array;
  g: Uint32Array;
  b: Uint32Array;
  luma: Uint32Array;
} {
  const sample = document.createElement('canvas');
  sample.width = 160;
  sample.height = 120;
  const ctx = sample.getContext('2d', { willReadFrequently: true });
  const r = new Uint32Array(256);
  const g = new Uint32Array(256);
  const b = new Uint32Array(256);
  const luma = new Uint32Array(256);
  if (!ctx) return { r, g, b, luma };

  ctx.drawImage(canvas, 0, 0, 160, 120);
  const d = ctx.getImageData(0, 0, 160, 120).data;
  for (let i = 0; i < d.length; i += 4) {
    const rv = d[i];
    const gv = d[i + 1];
    const bv = d[i + 2];
    r[rv]++;
    g[gv]++;
    b[bv]++;
    luma[Math.min(255, Math.round(0.2126 * rv + 0.7152 * gv + 0.0722 * bv))]++;
  }
  return { r, g, b, luma };
}
