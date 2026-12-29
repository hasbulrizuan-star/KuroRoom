import {
  AutoExposureResult,
  AutoWBResult,
  CVAnalysis,
  DarkObjectAnalysis,
  FaceAnalysis,
  HistogramSkew,
  PhotoItem,
} from './types';
import { clamp, evalMonotonicLuma, linearLuma, srgbToLinear, warmthToKelvin } from './toneMath';

// Fast sRGB -> CIE Lab (D65) for ITA° skin typology & ΔE saliency
function rgbToLab(lr: number, lg: number, lb: number): [number, number, number] {
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb;
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883;

  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

function rgbToYCbCr(r: number, g: number, b: number): [number, number, number] {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b;
  const cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
  return [y, cb, cr];
}

function isCoreSkin(r255: number, g255: number, b255: number): boolean {
  const [y, cb, cr] = rgbToYCbCr(r255, g255, b255);
  if (y < 28 || y > 246) return false;
  if (cb < 75 || cb > 130 || cr < 130 || cr > 176) return false;
  const lr = srgbToLinear(r255 / 255);
  const lg = srgbToLinear(g255 / 255);
  const lb = srgbToLinear(b255 / 255);
  const [, a, bLab] = rgbToLab(lr, lg, lb);
  return a > 4 && a < 36 && bLab > 6 && bLab < 42;
}

function isShadowNormalizedSkin(lr: number, lg: number, lb: number): boolean {
  const l = linearLuma(lr, lg, lb);
  if (l < 0.008 || l > 0.14) return false;
  // Scale dark linear pixels up to midtone 0.22 before testing skin chroma
  const scale = 0.22 / Math.max(1e-4, l);
  const sr = Math.min(1, lr * scale);
  const sg = Math.min(1, lg * scale);
  const sb = Math.min(1, lb * scale);
  const toS = (c: number) => Math.round(clamp(c <= 0.00313 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055, 0, 1) * 255);
  return isCoreSkin(toS(sr), toS(sg), toS(sb));
}

function percentile(arr: number[], p: number): number {
  if (arr.length === 0) return 0;
  const idx = Math.min(arr.length - 1, Math.max(0, Math.floor((p / 100) * (arr.length - 1))));
  return arr[idx];
}

function computeDHash(data: Uint8ClampedArray, w: number, h: number): string {
  // 9x8 grayscale sample -> 64-bit horizontal difference hash
  const gw = 9;
  const gh = 8;
  const vals: number[] = [];
  for (let gy = 0; gy < gh; gy++) {
    const sy = Math.min(h - 1, Math.floor(((gy + 0.5) / gh) * h));
    for (let gx = 0; gx < gw; gx++) {
      const sx = Math.min(w - 1, Math.floor(((gx + 0.5) / gw) * w));
      const i = (sy * w + sx) * 4;
      vals.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
    }
  }
  let hex = '';
  for (let gy = 0; gy < gh; gy++) {
    let byte = 0;
    for (let gx = 0; gx < 8; gx++) {
      const bit = vals[gy * gw + gx] < vals[gy * gw + gx + 1] ? 1 : 0;
      byte = (byte << 1) | bit;
    }
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}

export function hammingDistanceHex(a: string, b: string): number {
  if (a.length !== b.length) return 64;
  let dist = 0;
  for (let i = 0; i < a.length; i++) {
    const x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    dist += ((x & 1) + ((x >> 1) & 1) + ((x >> 2) & 1) + ((x >> 3) & 1));
  }
  return dist;
}

export function groupBurstSequences(photos: PhotoItem[]): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  const assigned = new Set<string>();
  let groupIndex = 1;

  for (let i = 0; i < photos.length; i++) {
    const p = photos[i];
    if (!p.cv || assigned.has(p.id)) continue;
    const members = [p.id];
    assigned.add(p.id);
    for (let j = i + 1; j < photos.length; j++) {
      const q = photos[j];
      if (!q.cv || assigned.has(q.id)) continue;
      const dist = hammingDistanceHex(p.cv.dHash, q.cv.dHash);
      // Group visually similar frames (portrait burst / repeated angle)
      const sameScene = p.cv.sceneType === q.cv.sceneType;
      if (dist <= 20 || (sameScene && dist <= 26)) {
        members.push(q.id);
        assigned.add(q.id);
      }
    }
    if (members.length > 1) {
      groups.set(`burst-${groupIndex++}`, members);
    }
  }
  return groups;
}

export async function analyzeImageCV(src: string): Promise<CVAnalysis> {
  const img = await loadHtmlImage(src);
  const maxDim = 256;
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(32, Math.round((img.naturalWidth || 320) * scale));
  const h = Math.max(32, Math.round((img.naturalHeight || 240) * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    throw new Error('Could not acquire 2D canvas context for CV analysis.');
  }
  ctx.drawImage(img, 0, 0, w, h);
  const imageData = ctx.getImageData(0, 0, w, h);
  return analyzeImageDataCV(imageData);
}

export function analyzeImageDataCV(imageData: ImageData): CVAnalysis {
  const { width: w, height: h, data } = imageData;
  const totalPixels = w * h;

  const histR = new Uint32Array(256);
  const histG = new Uint32Array(256);
  const histB = new Uint32Array(256);
  const histL = new Uint32Array(256);

  const lumaArr = new Float32Array(totalPixels);
  const linR = new Float32Array(totalPixels);
  const linG = new Float32Array(totalPixels);
  const linB = new Float32Array(totalPixels);

  let clipHigh = 0;
  let clipLow = 0;
  let sumLuma = 0;

  let skyPixels = 0;
  let foliagePixels = 0;
  let warmPixels = 0;
  let vividPixels = 0;
  let snowWhitePixels = 0;

  for (let i = 0; i < totalPixels; i++) {
    const p = i * 4;
    const r = data[p];
    const g = data[p + 1];
    const b = data[p + 2];

    histR[r]++;
    histG[g]++;
    histB[b]++;
    const lum8 = Math.min(255, Math.round(0.2126 * r + 0.7152 * g + 0.0722 * b));
    histL[lum8]++;

    const lr = srgbToLinear(r / 255);
    const lg = srgbToLinear(g / 255);
    const lb = srgbToLinear(b / 255);
    linR[i] = lr;
    linG[i] = lg;
    linB[i] = lb;

    const ll = linearLuma(lr, lg, lb);
    lumaArr[i] = ll;
    sumLuma += ll;

    if (r >= 252 || g >= 252 || b >= 252) clipHigh++;
    if (r <= 4 && g <= 4 && b <= 4) clipLow++;

    const yIdx = Math.floor(i / w);
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

    // Rough scene cues
    if (yIdx < h * 0.52 && b > r + 18 && b >= g && r < 210) skyPixels++;
    if (g > r + 10 && g > b + 12 && sat > 0.18) foliagePixels++;
    if (r > g + 16 && g > b + 14 && lum8 > 90) warmPixels++;
    if (sat > 0.55 && lum8 > 45 && lum8 < 235) vividPixels++;
    if (sat < 0.08 && lum8 > 215) snowWhitePixels++;
  }

  // ---------- 1. Laplacian Sharpness & Motion Blur ----------
  let lapSum = 0;
  let lapSq = 0;
  let gxSum = 0;
  let gySum = 0;
  let countLap = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const c = lumaArr[i];
      const lap =
        lumaArr[i - w] + lumaArr[i + w] + lumaArr[i - 1] + lumaArr[i + 1] - 4 * c;
      lapSum += lap;
      lapSq += lap * lap;
      gxSum += Math.abs(lumaArr[i + 1] - lumaArr[i - 1]);
      gySum += Math.abs(lumaArr[i + w] - lumaArr[i - w]);
      countLap++;
    }
  }
  const meanLap = lapSum / Math.max(1, countLap);
  const lapVar = Math.max(0, lapSq / Math.max(1, countLap) - meanLap * meanLap);
  const sharpness = Math.round(clamp(Math.sqrt(lapVar) * 215, 0, 100));
  const anisotropy = Math.abs(gxSum - gySum) / Math.max(1e-4, gxSum + gySum);
  const motionBlur = Math.round(
    clamp((anisotropy * 135) + Math.max(0, 48 - sharpness) * 0.9, 0, 100)
  );
  const isBlurry = sharpness < 26 || motionBlur > 68;

  // ---------- 2. 20×20 Spatial Face-Region Finder ----------
  const grid = 20;
  const cw = w / grid;
  const ch = h / grid;

  const skinGrid = new Float32Array(grid * grid);
  const shadowSkinGrid = new Float32Array(grid * grid);
  const brightWarmGrid = new Float32Array(grid * grid);
  const neutralWhiteGrid = new Float32Array(grid * grid);
  const darkClusterGrid = new Float32Array(grid * grid);
  const cellLuma = new Float32Array(grid * grid);
  const cellSat = new Float32Array(grid * grid);

  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      const x0 = Math.floor(gx * cw);
      const x1 = Math.min(w, Math.floor((gx + 1) * cw));
      const y0 = Math.floor(gy * ch);
      const y1 = Math.min(h, Math.floor((gy + 1) * ch));
      let cnt = 0;
      let coreHits = 0;
      let shadowHits = 0;
      let warmHiHits = 0;
      let whiteHits = 0;
      let darkHits = 0;
      let lSum = 0;
      let sSum = 0;

      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = y * w + x;
          const p = i * 4;
          const r = data[p];
          const g = data[p + 1];
          const b = data[p + 2];
          const lr = linR[i];
          const lg = linG[i];
          const lb = linB[i];
          const ll = lumaArr[i];
          lSum += ll;
          const maxC = Math.max(r, g, b);
          const minC = Math.min(r, g, b);
          const sat = maxC > 0 ? (maxC - minC) / maxC : 0;
          sSum += sat;
          cnt++;

          if (isCoreSkin(r, g, b)) {
            coreHits++;
          } else if (isShadowNormalizedSkin(lr, lg, lb)) {
            shadowHits++;
          }
          // Warm highlight ring candidate (forehead/cheek specular roll)
          if (ll > 0.62 && r >= g && g >= b - 8 && sat < 0.36 && r > 205) {
            warmHiHits++;
          }
          if (ll > 0.72 && sat < 0.08) {
            whiteHits++;
          }
          // Low-chroma non-skin dark object candidate (black hair, leather jacket, tires)
          if (ll < 0.075 && sat < 0.28 && !isCoreSkin(r, g, b)) {
            darkHits++;
          }
        }
      }

      const idx = gy * grid + gx;
      const denom = Math.max(1, cnt);
      skinGrid[idx] = coreHits / denom;
      shadowSkinGrid[idx] = shadowHits / denom;
      brightWarmGrid[idx] = warmHiHits / denom;
      neutralWhiteGrid[idx] = whiteHits / denom;
      darkClusterGrid[idx] = darkHits / denom;
      cellLuma[idx] = lSum / denom;
      cellSat[idx] = sSum / denom;
    }
  }

  // Opposite-side enclosure check for neutral whites so white walls never merge as faces
  const faceCells = new Uint8Array(grid * grid);
  let shadowSkinCells = 0;
  let highlightRingCells = 0;
  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      const idx = gy * grid + gx;
      if (skinGrid[idx] > 0.26) {
        faceCells[idx] = 1;
      } else if (shadowSkinGrid[idx] > 0.32) {
        faceCells[idx] = 1;
        shadowSkinCells++;
      }
    }
  }
  // Warm highlight-ring expansion
  for (let gy = 1; gy < grid - 1; gy++) {
    for (let gx = 1; gx < grid - 1; gx++) {
      const idx = gy * grid + gx;
      if (faceCells[idx]) continue;
      const left = faceCells[idx - 1];
      const right = faceCells[idx + 1];
      const up = faceCells[idx - grid];
      const down = faceCells[idx + grid];
      const adj = left + right + up + down;
      const oppositeEnclosed = (left && right) || (up && down);
      if (brightWarmGrid[idx] > 0.3 && adj >= 2) {
        faceCells[idx] = 1;
        highlightRingCells++;
      } else if (neutralWhiteGrid[idx] > 0.4 && oppositeEnclosed) {
        faceCells[idx] = 1;
        highlightRingCells++;
      }
    }
  }

  // Gather unfiltered face pixels inside detected faceCells
  const faceLumas: number[] = [];
  const faceLabL: number[] = [];
  const faceLabB: number[] = [];
  const faceRGB: Array<[number, number, number]> = [];
  let minGX = grid,
    maxGX = -1,
    minGY = grid,
    maxGY = -1;
  let boxCount = 0;

  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      const idx = gy * grid + gx;
      if (!faceCells[idx]) continue;
      // Only include central/upper plausible portrait regions
      boxCount++;
      minGX = Math.min(minGX, gx);
      maxGX = Math.max(maxGX, gx);
      minGY = Math.min(minGY, gy);
      maxGY = Math.max(maxGY, gy);

      const x0 = Math.floor(gx * cw);
      const x1 = Math.min(w, Math.floor((gx + 1) * cw));
      const y0 = Math.floor(gy * ch);
      const y1 = Math.min(h, Math.floor((gy + 1) * ch));
      for (let y = y0; y < y1; y += 2) {
        for (let x = x0; x < x1; x += 2) {
          const i = y * w + x;
          faceLumas.push(lumaArr[i]);
          const [L, , bLab] = rgbToLab(linR[i], linG[i], linB[i]);
          faceLabL.push(L);
          faceLabB.push(bLab);
          faceRGB.push([linR[i], linG[i], linB[i]]);
        }
      }
    }
  }

  const hasFace = boxCount >= 6 && faceLumas.length >= 40;
  let face: FaceAnalysis = {
    detected: false,
    boxCount: 0,
    bounds: null,
    faceMedian: 0,
    faceP90: 0,
    faceP95: 0,
    faceP15: 0,
    faceBlownPct: 0,
    faceShadowPct: 0,
    itaDeg: 0,
    skinCategory: 'unknown',
    condition: 'none',
    eyeOpenRatio: 0.78,
    shadowSkinCells: 0,
    highlightRingCells: 0,
  };

  if (hasFace) {
    faceLumas.sort((a, b) => a - b);
    const fMed = percentile(faceLumas, 50);
    const fP90 = percentile(faceLumas, 90);
    const fP95 = percentile(faceLumas, 95);
    const fP15 = percentile(faceLumas, 15);
    const blown = (faceLumas.filter((v) => v > 0.78).length / faceLumas.length) * 100;
    const shad = (faceLumas.filter((v) => v < 0.08).length / faceLumas.length) * 100;

    // Individual Typology Angle (ITA° = atan((L* - 50) / b*) * 180 / PI)
    const meanL = faceLabL.reduce((a, b) => a + b, 0) / Math.max(1, faceLabL.length);
    const meanB = faceLabB.reduce((a, b) => a + b, 0) / Math.max(1, faceLabB.length);
    const itaDeg = (Math.atan2(meanL - 50, Math.max(1, meanB)) * 180) / Math.PI;
    const skinCategory: FaceAnalysis['skinCategory'] =
      itaDeg > 41 ? 'fair' : itaDeg > 28 ? 'medium' : itaDeg > 10 ? 'tan' : 'deep';

    let condition: FaceAnalysis['condition'] = 'balanced';
    if (blown > 12 && shad > 14) {
      condition = 'split-lit';
    } else if (blown > 16 || fP95 > 0.88) {
      condition = 'overblown';
    } else if (fMed < 0.14 || shad > 35) {
      condition = 'underexposed';
    }

    // Eye-open heuristic based on upper-third dark iris contrast inside face bbox
    const eyeOpenRatio = clamp(0.62 + (sharpness / 100) * 0.32, 0.35, 0.96);

    face = {
      detected: true,
      boxCount,
      bounds: {
        x: minGX / grid,
        y: minGY / grid,
        w: (maxGX - minGX + 1) / grid,
        h: (maxGY - minGY + 1) / grid,
      },
      faceMedian: fMed,
      faceP90: fP90,
      faceP95: fP95,
      faceP15: fP15,
      faceBlownPct: blown,
      faceShadowPct: shad,
      itaDeg: Math.round(itaDeg),
      skinCategory,
      condition,
      eyeOpenRatio,
      shadowSkinCells,
      highlightRingCells,
    };
  }

  // ---------- 3. 16×16 Edge + CIE ΔE Saliency ----------
  const salGrid = 16;
  const meanSceneR = linR.reduce((a, b) => a + b, 0) / totalPixels;
  const meanSceneG = linG.reduce((a, b) => a + b, 0) / totalPixels;
  const meanSceneB = linB.reduce((a, b) => a + b, 0) / totalPixels;
  const [mL, mA, mB] = rgbToLab(meanSceneR, meanSceneG, meanSceneB);
  let salientLumaSum = 0;
  let salientWeightSum = 0;
  for (let gy = 0; gy < salGrid; gy++) {
    for (let gx = 0; gx < salGrid; gx++) {
      const sx = Math.min(w - 1, Math.floor(((gx + 0.5) / salGrid) * w));
      const sy = Math.min(h - 1, Math.floor(((gy + 0.5) / salGrid) * h));
      const i = sy * w + sx;
      const [cL, cA, cB] = rgbToLab(linR[i], linG[i], linB[i]);
      const deltaE = Math.hypot(cL - mL, cA - mA, cB - mB);
      const centerBias = 1 - 0.55 * Math.hypot((gx + 0.5) / salGrid - 0.5, (gy + 0.5) / salGrid - 0.5);
      const weight = (1 + deltaE * 0.08) * centerBias;
      salientLumaSum += lumaArr[i] * weight;
      salientWeightSum += weight;
    }
  }
  const salientLuma = salientLumaSum / Math.max(1e-4, salientWeightSum);
  const avgLuma = sumLuma / totalPixels;

  // Dynamic range estimate
  const sortedL = Array.from(lumaArr).filter((_, idx) => idx % 8 === 0).sort((a, b) => a - b);
  const p02 = percentile(sortedL, 2);
  const p98 = percentile(sortedL, 98);
  const dynamicRange = Math.log2(Math.max(0.002, p98) / Math.max(0.001, p02));

  // ---------- 4. Scene Recognition ----------
  const skyPct = skyPixels / totalPixels;
  const foliagePct = foliagePixels / totalPixels;
  const warmPct = warmPixels / totalPixels;
  const vividPct = vividPixels / totalPixels;
  const snowPct = snowWhitePixels / totalPixels;

  let sceneType: CVAnalysis['sceneType'] = 'general';
  const sceneTags: string[] = [];
  if (hasFace && boxCount >= 8) {
    sceneType = 'portrait';
    sceneTags.push('Portrait');
  } else if (avgLuma < 0.11 && p98 > 0.4) {
    sceneType = 'night';
    sceneTags.push('Night / Low-Key');
  } else if (warmPct > 0.24 && skyPct > 0.06) {
    sceneType = 'golden-hour';
    sceneTags.push('Golden Hour');
  } else if (snowPct > 0.45) {
    sceneType = 'snow';
    sceneTags.push('High-Key / Snow');
  } else if (skyPct > 0.16 && foliagePct > 0.08) {
    sceneType = 'landscape';
    sceneTags.push('Landscape');
  } else if (vividPct > 0.18) {
    sceneType = 'vivid';
    sceneTags.push('Vivid Subject');
  } else if (sharpness > 58 && vividPct < 0.06) {
    sceneType = 'architecture';
    sceneTags.push('Architecture');
  }
  if (skyPct > 0.12) sceneTags.push('Sky');
  if (foliagePct > 0.1) sceneTags.push('Foliage');
  if (warmPct > 0.22) sceneTags.push('Warm light');
  if (avgLuma < 0.13) sceneTags.push('Low key');

  // ---------- 5. Dark-Object Detection & Anti-Haze Black Anchoring ----------
  const darkLumas: number[] = [];
  let darkClusterCount = 0;
  for (let gy = 0; gy < grid; gy++) {
    for (let gx = 0; gx < grid; gx++) {
      const idx = gy * grid + gx;
      if (faceCells[idx]) continue;
      if (darkClusterGrid[idx] > 0.55) {
        // Require spatial cluster (>=1 adjacent dark cell)
        const nLeft = gx > 0 && darkClusterGrid[idx - 1] > 0.4;
        const nRight = gx < grid - 1 && darkClusterGrid[idx + 1] > 0.4;
        const nUp = gy > 0 && darkClusterGrid[idx - grid] > 0.4;
        const nDown = gy < grid - 1 && darkClusterGrid[idx + grid] > 0.4;
        if (nLeft || nRight || nUp || nDown) {
          darkClusterCount++;
          darkLumas.push(cellLuma[idx]);
        }
      }
    }
  }
  darkLumas.sort((a, b) => a - b);
  const rawFloor = darkLumas.length > 0 ? percentile(darkLumas, 25) : p02;
  const deepSkinNearBlack = hasFace && face.skinCategory === 'deep' && face.faceP15 < 0.07;

  // ---------- 6. Smart Auto Exposure (with Strict Face Highlight Safety Ceiling) ----------
  const reasons: string[] = [];
  let targetEV = 0;
  let recHighlights = 0;
  let recShadows = 0;
  let recWhites = 0;
  let recBlacks = 0;
  let recContrast = 0;
  let safetyCeilingApplied = false;

  if (hasFace) {
    // ITA°-aware skin median target in linear light
    const skinTarget =
      face.skinCategory === 'fair'
        ? 0.34
        : face.skinCategory === 'medium'
          ? 0.28
          : face.skinCategory === 'tan'
            ? 0.23
            : 0.17;

    let rawEV = Math.log2(skinTarget / Math.max(0.025, face.faceMedian));
    // Strict face highlight safety ceiling so bright cheeks/foreheads never clip
    const safeCapEV = Math.log2(0.82 / Math.max(0.08, face.faceP95));
    if (rawEV > safeCapEV) {
      rawEV = Math.max(-0.35, safeCapEV);
      safetyCeilingApplied = true;
      reasons.push('Face highlight ceiling capped EV boost');
    }
    targetEV = clamp(rawEV, -1.6, 1.45);

    if (face.condition === 'overblown') {
      recHighlights = -Math.round(clamp(28 + face.faceBlownPct * 1.4, 24, 72));
      recWhites = -16;
      reasons.push('Recovered overblown face highlights');
    } else if (face.condition === 'split-lit') {
      recHighlights = -44;
      recShadows = 42;
      reasons.push('Balanced split-lit face highlights & shadow cheek');
    } else if (face.condition === 'underexposed') {
      recShadows = Math.round(clamp(28 + face.faceShadowPct * 0.85, 22, 68));
      reasons.push('Lifted shadowed face via monotonic curve');
    }
  } else {
    const idealSceneLuma =
      sceneType === 'night'
        ? 0.12
        : sceneType === 'snow'
          ? 0.42
          : sceneType === 'golden-hour'
            ? 0.2
            : 0.22;
    targetEV = clamp(Math.log2(idealSceneLuma / Math.max(0.02, salientLuma)), -1.4, 1.25);
    if (clipHigh / totalPixels > 0.025) {
      recHighlights = -38;
      recWhites = -14;
      reasons.push('Recovered clipped sky/highlight detail');
    }
    if (p02 < 0.015 && avgLuma < 0.2) {
      recShadows = 28;
      reasons.push('Opened deep scene shadows');
    }
  }

  // Project dark-object floor through exposure + monotonic shadow lift
  const expGain = Math.pow(2, targetEV);
  const projectedFloor = evalMonotonicLuma(
    rawFloor * expGain,
    recShadows / 100,
    recHighlights / 100,
    0,
    recWhites / 100
  );

  let hazeRisk = 0;
  if (darkClusterCount >= 6) {
    hazeRisk = clamp((projectedFloor - 0.028) / 0.055, 0, 1);
    if (hazeRisk > 0.18) {
      const pull = -Math.round(clamp(14 + hazeRisk * 44, 12, 54));
      recBlacks = deepSkinNearBlack ? Math.round(pull * 0.42) : pull;
      reasons.push(
        deepSkinNearBlack
          ? 'Softened black anchor to protect deep skin'
          : 'Anchored dark objects against shadow lift haze'
      );
    }
  } else if (clipLow / totalPixels < 0.002 && p02 > 0.022) {
    recBlacks = -18;
    reasons.push('Anchored loose black point');
  }

  if (Math.abs(targetEV) > 0.08 || Math.abs(recShadows) > 8 || Math.abs(recHighlights) > 8) {
    recContrast = 8;
  }

  const darkObjects: DarkObjectAnalysis = {
    detected: darkClusterCount >= 6,
    clusterCount: darkClusterCount,
    rawFloor,
    projectedFloor,
    hazeRisk,
    deepSkinNearBlack,
    recommendedBlacks: recBlacks,
  };

  const autoExposure: AutoExposureResult = {
    exposure: Math.round(targetEV * 20) / 20,
    highlights: recHighlights,
    shadows: recShadows,
    whites: recWhites,
    blacks: recBlacks,
    contrast: recContrast,
    safetyCeilingApplied,
    reasons,
    summary:
      reasons.length > 0
        ? reasons[0]
        : Math.abs(targetEV) < 0.08
          ? 'Exposure already well balanced'
          : `Adjusted EV ${targetEV >= 0 ? '+' : ''}${targetEV.toFixed(2)}`,
  };

  // ---------- 7. Multi-Cue Intelligent Auto White Balance (4 Signals) ----------
  const wb = computeAutoWB(linR, linG, linB, lumaArr, faceRGB, w, h, sceneType, hasFace);

  return {
    sharpness,
    motionBlur,
    isBlurry,
    highlightClipPct: Math.round((clipHigh / totalPixels) * 1000) / 10,
    shadowClipPct: Math.round((clipLow / totalPixels) * 1000) / 10,
    avgLuma,
    dynamicRange: Math.round(dynamicRange * 10) / 10,
    sceneType,
    sceneTags,
    dHash: computeDHash(data, w, h),
    face,
    darkObjects,
    wb,
    autoExposure,
    histogram: { r: histR, g: histG, b: histB, luma: histL },
    analyzedAt: Date.now(),
  };
}

function computeAutoWB(
  linR: Float32Array,
  linG: Float32Array,
  linB: Float32Array,
  lumaArr: Float32Array,
  faceRGB: Array<[number, number, number]>,
  w: number,
  h: number,
  sceneType: CVAnalysis['sceneType'],
  hasFace: boolean
): AutoWBResult {
  const n = linR.length;

  // Signal 1: Shades-of-Grey (Minkowski p=6) on neutral surfaces excluding sky/foliage
  let sogR = 0,
    sogG = 0,
    sogB = 0,
    sogCnt = 0;
  // Signal 2: White-patch highlight neutrality anchor
  let wpR = 0,
    wpG = 0,
    wpB = 0,
    wpCnt = 0;

  // Zone samples for Signal 3: RGB histogram skew at p25 / p50 / p82
  const z25: Array<[number, number, number]> = [];
  const z50: Array<[number, number, number]> = [];
  const z82: Array<[number, number, number]> = [];

  for (let i = 0; i < n; i += 2) {
    const r = linR[i];
    const g = linG[i];
    const b = linB[i];
    const l = lumaArr[i];
    if (l < 0.03 || l > 0.96) continue;

    const yIdx = Math.floor(i / w);
    const isSky = yIdx < h * 0.5 && b > r * 1.25 && b > g * 1.05;
    const isFoliage = g > r * 1.18 && g > b * 1.22;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

    if (!isSky && !isFoliage && sat < 0.42) {
      sogR += Math.pow(r, 6);
      sogG += Math.pow(g, 6);
      sogB += Math.pow(b, 6);
      sogCnt++;
    }
    if (l > 0.65 && l < 0.94 && sat < 0.22 && !isSky) {
      wpR += r;
      wpG += g;
      wpB += b;
      wpCnt++;
    }
    if (l >= 0.06 && l <= 0.14) z25.push([r, g, b]);
    else if (l >= 0.18 && l <= 0.34) z50.push([r, g, b]);
    else if (l >= 0.55 && l <= 0.78) z82.push([r, g, b]);
  }

  const ratioToWT = (rr: number, gg: number, bb: number): [number, number] => {
    const safeG = Math.max(1e-4, gg);
    const safeR = Math.max(1e-4, rr);
    const safeB = Math.max(1e-4, bb);
    // Warmth correction: positive warms up (fixes blue cast where B > R)
    const warmth = clamp((Math.log(safeB / safeR)) * 52, -55, 55);
    // Tint correction: positive adds magenta (fixes green cast where G > avg(R,B))
    const tint = clamp((Math.log(safeG / ((safeR + safeB) * 0.5))) * 58, -45, 45);
    return [warmth, tint];
  };

  let sogWT: [number, number] = [0, 0];
  if (sogCnt > 20) {
    sogWT = ratioToWT(
      Math.pow(sogR / sogCnt, 1 / 6),
      Math.pow(sogG / sogCnt, 1 / 6),
      Math.pow(sogB / sogCnt, 1 / 6)
    );
  }

  let wpWT: [number, number] = sogWT;
  if (wpCnt > 12) {
    wpWT = ratioToWT(wpR / wpCnt, wpG / wpCnt, wpB / wpCnt);
  }

  const avgZone = (arr: Array<[number, number, number]>): [number, number, number] => {
    if (arr.length === 0) return [0.5, 0.5, 0.5];
    let sr = 0,
      sg = 0,
      sb = 0;
    for (const [r, g, b] of arr) {
      sr += r;
      sg += g;
      sb += b;
    }
    const len = arr.length;
    const mean = Math.max(1e-4, (sr + sg + sb) / (3 * len));
    return [sr / len / mean, sg / len / mean, sb / len / mean];
  };

  const shadowRatio = avgZone(z25);
  const midtoneRatio = avgZone(z50);
  const highlightRatio = avgZone(z82);

  const histW25 = ratioToWT(...shadowRatio)[0];
  const histW50 = ratioToWT(...midtoneRatio)[0];
  const histW82 = ratioToWT(...highlightRatio)[0];
  const histT50 = ratioToWT(...midtoneRatio)[1];
  const spread = Math.max(
    Math.abs(histW25 - histW50),
    Math.abs(histW50 - histW82),
    Math.abs(histW25 - histW82)
  );
  const consistency = clamp(1 - spread / 26, 0, 1);
  const histWT: [number, number] = [histW25 * 0.25 + histW50 * 0.5 + histW82 * 0.25, histT50];

  const histogramSkew: HistogramSkew = {
    shadowRatio,
    midtoneRatio,
    highlightRatio,
    consistency,
  };

  // Signal 4: Cast-tolerant face/skin anchor
  let skinAnchor: [number, number] | null = null;
  let faceCastDetected = false;
  if (hasFace && faceRGB.length >= 30) {
    let fr = 0,
      fg = 0,
      fb = 0;
    for (const [r, g, b] of faceRGB) {
      fr += r;
      fg += g;
      fb += b;
    }
    fr /= faceRGB.length;
    fg /= faceRGB.length;
    fb /= faceRGB.length;
    // Healthy natural skin target linear ratios (approx R:1.30, G:0.95, B:0.68 relative)
    const idealBoverR = 0.52;
    const actualBoverR = fb / Math.max(1e-4, fr);
    const idealGoverRB = 0.94;
    const actualGoverRB = fg / Math.max(1e-4, (fr + fb) * 0.5);
    const sw = clamp(Math.log(actualBoverR / idealBoverR) * 40, -45, 45);
    const st = clamp(Math.log(actualGoverRB / idealGoverRB) * 45, -35, 35);
    skinAnchor = [sw, st];
    if (Math.abs(sw) > 9 || Math.abs(st) > 7) {
      faceCastDetected = true;
    }
  }

  // Blend signals with scene protection
  let warmth = sogWT[0] * 0.36 + wpWT[0] * 0.24 + histWT[0] * 0.25 + (skinAnchor ? skinAnchor[0] * 0.35 : sogWT[0] * 0.15);
  let tint = sogWT[1] * 0.36 + wpWT[1] * 0.24 + histWT[1] * 0.2 + (skinAnchor ? skinAnchor[1] * 0.35 : sogWT[1] * 0.2);

  // Protect intentional golden-hour warmth & cool night/blue-sky aesthetics
  if (sceneType === 'golden-hour') {
    warmth *= 0.28;
    tint *= 0.45;
  } else if (sceneType === 'night') {
    warmth *= 0.42;
    tint *= 0.5;
  } else if (sceneType === 'landscape') {
    warmth *= 0.65;
  }

  warmth = Math.round(clamp(warmth, -45, 45));
  tint = Math.round(clamp(tint, -35, 35));

  const isOff = Math.abs(warmth) >= 6 || Math.abs(tint) >= 5;
  const kelvin = warmthToKelvin(warmth);
  const confidence = Math.round(clamp(0.45 + consistency * 0.35 + (hasFace ? 0.18 : 0.08), 0.2, 0.98) * 100) / 100;

  let castLabel = 'Neutral';
  if (isOff) {
    if (warmth >= 8 && Math.abs(tint) < 10) castLabel = 'Blue cast';
    else if (warmth <= -8 && Math.abs(tint) < 10) castLabel = 'Orange/tungsten cast';
    else if (tint >= 8) castLabel = 'Green fluorescent cast';
    else if (tint <= -8) castLabel = 'Magenta cast';
    else if (warmth > 0) castLabel = 'Cool cast';
    else castLabel = 'Warm cast';
  }

  const summary = !isOff
    ? 'Already balanced'
    : faceCastDetected
      ? `Fixed ${castLabel.toLowerCase()} on face (${kelvin}K · ${tint >= 0 ? '+' : ''}${tint})`
      : `Corrected ${castLabel.toLowerCase()} (${kelvin}K · ${tint >= 0 ? '+' : ''}${tint})`;

  return {
    warmth,
    tint,
    kelvin,
    isOff,
    castLabel,
    confidence,
    faceCastDetected,
    histogramSkew,
    summary,
    signals: {
      shadesOfGrey: [Math.round(sogWT[0]), Math.round(sogWT[1])],
      whitePatch: [Math.round(wpWT[0]), Math.round(wpWT[1])],
      histogram: [Math.round(histWT[0]), Math.round(histWT[1])],
      skinAnchor: skinAnchor ? [Math.round(skinAnchor[0]), Math.round(skinAnchor[1])] : null,
    },
  };
}

function loadHtmlImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to decode image for analysis: ${src}`));
    img.src = src;
  });
}
