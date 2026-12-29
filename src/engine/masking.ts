import { CVAnalysis, MaskCategory, MaskLayer, MaskTargetId, MaskTargetSpec } from './types';
import { clamp, createDefaultMaskAdjustments, linearLuma, srgbToLinear } from './toneMath';

export const MASK_CATEGORIES: Array<{ id: MaskCategory; label: string }> = [
  { id: 'people', label: 'People' },
  { id: 'animals', label: 'Animals' },
  { id: 'scenery', label: 'Scenery' },
  { id: 'objects', label: 'Objects' },
  { id: 'manual', label: 'Manual' },
];

/**
 * Exact 32 mask targets across 5 categories.
 * Local MediaPipe WASM/.task bundles load from /mediapipe/ when present;
 * graceful on-device chroma/spatial/CV heuristic masks run instantaneously offline.
 */
export const MASK_TARGETS: MaskTargetSpec[] = [
  // People (10)
  { id: 'person_entire', label: 'Entire Person', category: 'people', model: 'selfie_multiclass', description: 'Full foreground person silhouette' },
  { id: 'person_face_skin', label: 'Face Skin', category: 'people', model: 'face_landmarker', description: 'Facial skin excluding eyes & lips' },
  { id: 'person_body_skin', label: 'Body Skin', category: 'people', model: 'selfie_multiclass', description: 'Neck, arms, hands & body skin' },
  { id: 'person_hair', label: 'Hair', category: 'people', model: 'selfie_multiclass', description: 'Hair strands and crown region' },
  { id: 'person_eyes', label: 'Eyes & Iris', category: 'people', model: 'face_landmarker', description: 'Sclera and iris catchlights' },
  { id: 'person_eyebrows', label: 'Eyebrows', category: 'people', model: 'face_landmarker', description: 'Left and right brow arches' },
  { id: 'person_lips', label: 'Lips', category: 'people', model: 'face_landmarker', description: 'Upper and lower lip contour' },
  { id: 'person_teeth', label: 'Teeth', category: 'people', model: 'face_landmarker', description: 'Bright neutral teeth region' },
  { id: 'person_clothes', label: 'Clothes', category: 'people', model: 'selfie_multiclass', description: 'Jackets, shirts, and fabrics' },
  { id: 'person_accessories', label: 'Accessories', category: 'people', model: 'selfie_multiclass', description: 'Glasses, jewelry, hats, bags' },
  // Animals (7)
  { id: 'animal_any', label: 'Any Animal', category: 'animals', model: 'deeplab_v3', description: 'Primary wildlife or pet subject' },
  { id: 'animal_cat', label: 'Cat', category: 'animals', model: 'deeplab_v3', description: 'Feline segmentation class' },
  { id: 'animal_dog', label: 'Dog', category: 'animals', model: 'deeplab_v3', description: 'Canine segmentation class' },
  { id: 'animal_bird', label: 'Bird', category: 'animals', model: 'deeplab_v3', description: 'Avian segmentation class' },
  { id: 'animal_horse', label: 'Horse', category: 'animals', model: 'deeplab_v3', description: 'Equine segmentation class' },
  { id: 'animal_sheep', label: 'Sheep', category: 'animals', model: 'deeplab_v3', description: 'Ovine segmentation class' },
  { id: 'animal_cow', label: 'Cow', category: 'animals', model: 'deeplab_v3', description: 'Bovine segmentation class' },
  // Scenery (6)
  { id: 'scene_sky', label: 'Sky', category: 'scenery', model: 'deeplab_v3', description: 'Open sky and bright cloud region' },
  { id: 'scene_water', label: 'Water', category: 'scenery', model: 'deeplab_v3', description: 'Ocean, lake, rain reflections' },
  { id: 'scene_foliage', label: 'Foliage', category: 'scenery', model: 'deeplab_v3', description: 'Trees, grass, plants, leaves' },
  { id: 'scene_ground', label: 'Ground', category: 'scenery', model: 'deeplab_v3', description: 'Road, stone, terrain, floor' },
  { id: 'scene_architecture', label: 'Architecture', category: 'scenery', model: 'deeplab_v3', description: 'Buildings, concrete, walls' },
  { id: 'scene_background', label: 'Background', category: 'scenery', model: 'selfie_multiclass', description: 'Inverted primary subject area' },
  // Objects (4)
  { id: 'object_subject', label: 'Main Subject', category: 'objects', model: 'deeplab_v3', description: 'High-saliency foreground anchor' },
  { id: 'object_vehicles', label: 'Vehicles', category: 'objects', model: 'deeplab_v3', description: 'Cars, bikes, transit vehicles' },
  { id: 'object_furniture', label: 'Furniture', category: 'objects', model: 'deeplab_v3', description: 'Chairs, tables, studio props' },
  { id: 'object_props', label: 'Indoor Props', category: 'objects', model: 'deeplab_v3', description: 'Small tabletop & interior items' },
  // Manual (5)
  { id: 'manual_brush', label: 'Freehand Brush', category: 'manual', model: 'manual', description: 'Paint or erase with feather & flow' },
  { id: 'manual_linear', label: 'Linear Gradient', category: 'manual', model: 'manual', description: 'Directional smooth transition' },
  { id: 'manual_radial', label: 'Radial Gradient', category: 'manual', model: 'manual', description: 'Elliptical center/edge mask' },
  { id: 'manual_luminance', label: 'Luminance Range', category: 'manual', model: 'manual', description: 'Isolate highlights, mids, or shadows' },
  { id: 'manual_color', label: 'Color Range', category: 'manual', model: 'manual', description: 'Target a specific hue/chroma band' },
];

export function getMaskTargetSpec(id: MaskTargetId): MaskTargetSpec {
  return MASK_TARGETS.find((t) => t.id === id) || MASK_TARGETS[0];
}

export function createMaskLayer(target: MaskTargetId, name?: string): MaskLayer {
  const spec = getMaskTargetSpec(target);
  const shape: MaskLayer['shape'] = {};
  if (target === 'manual_linear') {
    shape.x1 = 0.5;
    shape.y1 = 0.08;
    shape.x2 = 0.5;
    shape.y2 = 0.55;
  } else if (target === 'manual_radial') {
    shape.cx = 0.5;
    shape.cy = 0.45;
    shape.rx = 0.28;
    shape.ry = 0.34;
    shape.feather = 55;
  } else if (target === 'manual_luminance') {
    shape.lumMin = 0.55;
    shape.lumMax = 1.0;
    shape.lumSmooth = 0.14;
  } else if (target === 'manual_color') {
    shape.targetR = 0.32;
    shape.targetG = 0.52;
    shape.targetB = 0.78;
    shape.colorTolerance = 0.28;
  } else if (target === 'manual_brush') {
    shape.brushStrokes = [];
  }

  return {
    id: `mask_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name: name || spec.label,
    target,
    category: spec.category,
    enabled: true,
    invert: false,
    feather: 32,
    opacity: 100,
    shape,
    adjustments: createDefaultMaskAdjustments(),
  };
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / Math.max(1e-5, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

/**
 * Computes a soft Uint8Array alpha raster (rw x rh) for a mask layer.
 * Uses local CV face bounds, chroma/luminance heuristics, and exact geometric shapes.
 */
export function generateMaskRaster(
  layer: MaskLayer,
  imageData: ImageData,
  cv: CVAnalysis | null,
  rw = 192,
  rh = 144
): { width: number; height: number; raster: Uint8Array } {
  const { width: iw, height: ih, data } = imageData;
  const raster = new Uint8Array(rw * rh);
  const fb = cv?.face?.bounds || { x: 0.38, y: 0.16, w: 0.24, h: 0.34 };
  const fcx = fb.x + fb.w * 0.5;
  const fcy = fb.y + fb.h * 0.5;

  const target = layer.target;

  for (let y = 0; y < rh; y++) {
    const ny = (y + 0.5) / rh;
    const sy = Math.min(ih - 1, Math.floor(ny * ih));
    for (let x = 0; x < rw; x++) {
      const nx = (x + 0.5) / rw;
      const sx = Math.min(iw - 1, Math.floor(nx * iw));
      const p = (sy * iw + sx) * 4;
      const r8 = data[p];
      const g8 = data[p + 1];
      const b8 = data[p + 2];
      const r = r8 / 255;
      const g = g8 / 255;
      const b = b8 / 255;
      const l = linearLuma(srgbToLinear(r), srgbToLinear(g), srgbToLinear(b));
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

      let a = 0;

      if (target === 'manual_linear') {
        const x1 = layer.shape.x1 ?? 0.5;
        const y1 = layer.shape.y1 ?? 0.1;
        const x2 = layer.shape.x2 ?? 0.5;
        const y2 = layer.shape.y2 ?? 0.55;
        const dx = x2 - x1;
        const dy = y2 - y1;
        const len2 = Math.max(1e-5, dx * dx + dy * dy);
        const proj = ((nx - x1) * dx + (ny - y1) * dy) / len2;
        a = 1 - smoothstep(0, 1, proj);
      } else if (target === 'manual_radial') {
        const cx = layer.shape.cx ?? 0.5;
        const cy = layer.shape.cy ?? 0.45;
        const rx = Math.max(0.02, layer.shape.rx ?? 0.28);
        const ry = Math.max(0.02, layer.shape.ry ?? 0.34);
        const f = clamp((layer.shape.feather ?? 55) / 100, 0.05, 0.95);
        const d = Math.hypot((nx - cx) / rx, (ny - cy) / ry);
        a = 1 - smoothstep(1 - f, 1 + f * 0.2, d);
      } else if (target === 'manual_luminance') {
        const lo = layer.shape.lumMin ?? 0.5;
        const hi = layer.shape.lumMax ?? 1.0;
        const sm = Math.max(0.02, layer.shape.lumSmooth ?? 0.14);
        a = smoothstep(lo - sm, lo, l) * (1 - smoothstep(hi, hi + sm, l));
      } else if (target === 'manual_color') {
        const tr = layer.shape.targetR ?? 0.3;
        const tg = layer.shape.targetG ?? 0.5;
        const tb = layer.shape.targetB ?? 0.8;
        const tol = Math.max(0.05, layer.shape.colorTolerance ?? 0.28);
        const dist = Math.hypot(r - tr, g - tg, b - tb);
        a = 1 - smoothstep(tol * 0.45, tol, dist);
      } else if (target === 'manual_brush') {
        a = 0;
      } else if (target === 'scene_sky') {
        const isBrightSky = (b >= r * 0.95 && l > 0.22) || l > 0.72;
        const topBias = 1 - smoothstep(0.42, 0.78, ny);
        a = isBrightSky ? topBias * clamp(0.6 + (b - r) * 1.8 + (l - 0.5) * 0.9, 0, 1) : 0;
      } else if (target === 'scene_water') {
        const blueBias = clamp((b - r) * 2.5 + 0.2, 0, 1);
        const lowBias = smoothstep(0.32, 0.65, ny);
        a = blueBias * lowBias;
      } else if (target === 'scene_foliage') {
        const greenScore = clamp((g - Math.max(r * 0.95, b * 0.98)) * 4.2, 0, 1);
        a = greenScore * smoothstep(0.08, 0.25, sat);
      } else if (target === 'scene_ground') {
        a = smoothstep(0.55, 0.88, ny);
      } else if (target === 'scene_architecture') {
        const lowSat = 1 - smoothstep(0.06, 0.24, sat);
        a = lowSat * smoothstep(0.05, 0.22, l);
      } else if (target === 'scene_background') {
        const dist = Math.hypot((nx - fcx) / (fb.w * 1.15), (ny - (fcy + 0.22)) / (fb.h * 1.55));
        a = smoothstep(0.6, 1.35, dist);
      } else if (target === 'person_face_skin') {
        const skinScore = r > g && g > b - 0.04 && sat > 0.08 && sat < 0.55 && l > 0.05 ? 1 : 0.25;
        const dist = Math.hypot((nx - fcx) / (fb.w * 0.62), (ny - fcy) / (fb.h * 0.62));
        a = skinScore * (1 - smoothstep(0.55, 1.05, dist));
      } else if (target === 'person_eyes') {
        const eyeY = fb.y + fb.h * 0.36;
        const dL = Math.hypot((nx - (fcx - fb.w * 0.17)) / (fb.w * 0.12), (ny - eyeY) / (fb.h * 0.08));
        const dR = Math.hypot((nx - (fcx + fb.w * 0.17)) / (fb.w * 0.12), (ny - eyeY) / (fb.h * 0.08));
        a = 1 - smoothstep(0.45, 1.0, Math.min(dL, dR));
      } else if (target === 'person_eyebrows') {
        const browY = fb.y + fb.h * 0.27;
        const dL = Math.hypot((nx - (fcx - fb.w * 0.17)) / (fb.w * 0.15), (ny - browY) / (fb.h * 0.055));
        const dR = Math.hypot((nx - (fcx + fb.w * 0.17)) / (fb.w * 0.15), (ny - browY) / (fb.h * 0.055));
        a = 1 - smoothstep(0.45, 1.0, Math.min(dL, dR));
      } else if (target === 'person_lips') {
        const lipY = fb.y + fb.h * 0.7;
        const d = Math.hypot((nx - fcx) / (fb.w * 0.18), (ny - lipY) / (fb.h * 0.075));
        const redBias = clamp((r - g) * 2.8, 0.35, 1);
        a = redBias * (1 - smoothstep(0.45, 1.0, d));
      } else if (target === 'person_teeth') {
        const teethY = fb.y + fb.h * 0.7;
        const d = Math.hypot((nx - fcx) / (fb.w * 0.14), (ny - teethY) / (fb.h * 0.05));
        a = smoothstep(0.4, 0.75, l) * (1 - smoothstep(0.1, 0.26, sat)) * (1 - smoothstep(0.5, 1.0, d));
      } else if (target === 'person_hair') {
        const hairDist = Math.hypot((nx - fcx) / (fb.w * 0.9), (ny - (fb.y + fb.h * 0.12)) / (fb.h * 0.75));
        const darkScore = 1 - smoothstep(0.06, 0.22, l);
        a = darkScore * (1 - smoothstep(0.55, 1.05, hairDist));
      } else if (target === 'person_clothes') {
        const belowFace = smoothstep(fb.y + fb.h * 0.78, fb.y + fb.h * 1.1, ny);
        const horiz = 1 - smoothstep(fb.w * 0.9, fb.w * 2.1, Math.abs(nx - fcx));
        const darkFabric = 1 - smoothstep(0.08, 0.32, l);
        a = belowFace * horiz * clamp(0.45 + darkFabric * 0.55, 0, 1);
      } else if (target === 'person_body_skin') {
        const skinScore = r > g * 1.04 && g >= b * 1.02 && sat > 0.1 && sat < 0.55 ? 1 : 0;
        const outFace = smoothstep(0.5, 0.9, Math.hypot((nx - fcx) / (fb.w * 0.6), (ny - fcy) / (fb.h * 0.6)));
        a = skinScore * outFace;
      } else if (target === 'person_entire' || target === 'object_subject' || target.startsWith('animal_')) {
        const d = Math.hypot((nx - fcx) / 0.34, (ny - Math.max(0.48, fcy + 0.15)) / 0.48);
        a = 1 - smoothstep(0.55, 1.18, d);
      } else {
        // Accessories, vehicles, furniture, indoor props fallback spatial focus
        const d = Math.hypot((nx - 0.5) / 0.38, (ny - 0.58) / 0.34);
        a = (1 - smoothstep(0.5, 1.15, d)) * smoothstep(0.04, 0.18, sat + l * 0.4);
      }

      raster[y * rw + x] = Math.round(clamp(a, 0, 1) * 255);
    }
  }

  // Paint manual brush strokes if present
  if (target === 'manual_brush' && layer.shape.brushStrokes && layer.shape.brushStrokes.length > 0) {
    for (const stroke of layer.shape.brushStrokes) {
      const rad = Math.max(0.01, stroke.radius);
      const feather = clamp(stroke.feather, 0.05, 0.95);
      const flow = clamp(stroke.flow, 0.05, 1);
      for (const pt of stroke.points) {
        const x0 = Math.max(0, Math.floor((pt.x - rad) * rw));
        const x1 = Math.min(rw - 1, Math.ceil((pt.x + rad) * rw));
        const y0 = Math.max(0, Math.floor((pt.y - rad * (rw / rh)) * rh));
        const y1 = Math.min(rh - 1, Math.ceil((pt.y + rad * (rw / rh)) * rh));
        for (let y = y0; y <= y1; y++) {
          const ny = (y + 0.5) / rh;
          for (let x = x0; x <= x1; x++) {
            const nx = (x + 0.5) / rw;
            const d = Math.hypot(nx - pt.x, (ny - pt.y) * (rh / rw)) / rad;
            if (d >= 1) continue;
            const falloff = 1 - smoothstep(1 - feather, 1, d);
            const idx = y * rw + x;
            const cur = raster[idx] / 255;
            const next = stroke.erase ? cur * (1 - falloff * flow) : Math.max(cur, falloff * flow);
            raster[idx] = Math.round(clamp(next, 0, 1) * 255);
          }
        }
      }
    }
  }

  return { width: rw, height: rh, raster };
}
