export type FlagStatus = 'pick' | 'none' | 'reject';

export type ColorLabel = 'none' | 'red' | 'yellow' | 'green' | 'blue' | 'purple';

export type FilmProfileId =
  | 'natural'
  | 'classic-chrome'
  | 'velvia-50'
  | 'portra-400'
  | 'kodak-gold-200'
  | 'cinestill-800t'
  | 'acros-100-ii'
  | 'tri-x-400'
  | 'nostalgic-negative';

export type HSLBandKey =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'aqua'
  | 'blue'
  | 'purple'
  | 'magenta';

export interface HSLAdjustment {
  hue: number; // -100..100
  sat: number; // -100..100
  luma: number; // -100..100
}

export interface ColorWheelValue {
  hue: number; // 0..360
  sat: number; // 0..100
  luma: number; // -100..100
}

export interface ColorGrading {
  shadows: ColorWheelValue;
  midtones: ColorWheelValue;
  highlights: ColorWheelValue;
  balance: number; // -100..100
}

export interface CurvePoint {
  x: number; // 0..1
  y: number; // 0..1
}

export interface ToneCurve {
  master: CurvePoint[];
  red: CurvePoint[];
  green: CurvePoint[];
  blue: CurvePoint[];
}

export interface CropGeometry {
  x: number; // normalized 0..1
  y: number;
  w: number;
  h: number;
  aspect: string; // 'free' | '1:1' | '4:3' | '3:2' | '16:9' | '4:5'
  straighten: number; // -45..45 degrees
  rotate90: 0 | 1 | 2 | 3;
  flipH: boolean;
  flipV: boolean;
}

export interface CustomLut {
  id: string;
  name: string;
  size: number;
  data: Float32Array; // size^3 * 3 RGB values in 0..1
}

export type MaskCategory = 'people' | 'animals' | 'scenery' | 'objects' | 'manual';

export type MaskTargetId =
  // People (10)
  | 'person_entire'
  | 'person_face_skin'
  | 'person_body_skin'
  | 'person_hair'
  | 'person_eyes'
  | 'person_eyebrows'
  | 'person_lips'
  | 'person_teeth'
  | 'person_clothes'
  | 'person_accessories'
  // Animals (7)
  | 'animal_any'
  | 'animal_cat'
  | 'animal_dog'
  | 'animal_bird'
  | 'animal_horse'
  | 'animal_sheep'
  | 'animal_cow'
  // Scenery (6)
  | 'scene_sky'
  | 'scene_water'
  | 'scene_foliage'
  | 'scene_ground'
  | 'scene_architecture'
  | 'scene_background'
  // Objects (4)
  | 'object_subject'
  | 'object_vehicles'
  | 'object_furniture'
  | 'object_props'
  // Manual (5)
  | 'manual_brush'
  | 'manual_linear'
  | 'manual_radial'
  | 'manual_luminance'
  | 'manual_color';

export interface MaskTargetSpec {
  id: MaskTargetId;
  label: string;
  category: MaskCategory;
  model: 'selfie_multiclass' | 'face_landmarker' | 'deeplab_v3' | 'manual';
  description: string;
}

export interface MaskLocalAdjustments {
  exposure: number; // -4..4
  contrast: number; // -100..100
  highlights: number; // -100..100
  shadows: number; // -100..100
  whites: number; // -100..100
  blacks: number; // -100..100
  warmth: number; // -100..100
  tint: number; // -100..100
  vibrance: number; // -100..100
  saturation: number; // -100..100
  texture: number; // -100..100
  clarity: number; // -100..100
  dehaze: number; // -100..100
  sharpen: number; // 0..100
}

export interface MaskShapeParams {
  // Linear gradient
  x1?: number;
  y1?: number;
  x2?: number;
  y2?: number;
  // Radial gradient
  cx?: number;
  cy?: number;
  rx?: number;
  ry?: number;
  feather?: number; // 0..100
  // Luminance range
  lumMin?: number; // 0..1
  lumMax?: number; // 0..1
  lumSmooth?: number; // 0..0.5
  // Color range
  targetR?: number;
  targetG?: number;
  targetB?: number;
  colorTolerance?: number; // 0.05..0.6
  // Brush strokes stored in normalized 0..1 coordinates
  brushStrokes?: Array<{
    points: Array<{ x: number; y: number }>;
    radius: number;
    flow: number;
    feather: number;
    erase: boolean;
  }>;
}

export interface MaskLayer {
  id: string;
  name: string;
  target: MaskTargetId;
  category: MaskCategory;
  enabled: boolean;
  invert: boolean;
  feather: number; // 0..100
  opacity: number; // 0..100
  shape: MaskShapeParams;
  adjustments: MaskLocalAdjustments;
  // Cached mask raster (width x height single channel 0..255)
  rasterWidth?: number;
  rasterHeight?: number;
  raster?: Uint8Array;
}

export interface Adjustments {
  // Film & LUT
  profileId: FilmProfileId;
  profileStrength: number; // 0..100
  lutId: string | null;
  lutStrength: number; // 0..100

  // Exposure
  exposure: number; // -4..4 EV

  // Tone (strictly monotonic linear-light)
  contrast: number; // -100..100
  highlights: number; // -100..100
  shadows: number; // -100..100
  whites: number; // -100..100
  blacks: number; // -100..100

  // Tone Curve
  toneCurve: ToneCurve;

  // White balance
  temperature: number; // 2000..12000 Kelvin (5500 neutral)
  warmth: number; // -100..100 relative shift
  tint: number; // -100..100 green-magenta

  // Color
  vibrance: number; // -100..100
  saturation: number; // -100..100
  bw: boolean;
  hsl: Record<HSLBandKey, HSLAdjustment>;
  grading: ColorGrading;

  // Effects
  texture: number; // -100..100
  clarity: number; // -100..100
  dehaze: number; // -100..100
  grainAmount: number; // 0..100
  grainSize: number; // 0..100
  halation: number; // 0..100
  bloom: number; // 0..100
  bokehAmount: number; // 0..100
  bokehFocusRadius: number; // 10..90
  vignetteAmount: number; // -100..100
  vignetteMidpoint: number; // 0..100
  vignetteFeather: number; // 0..100

  // Detail
  sharpenAmount: number; // 0..100
  sharpenRadius: number; // 0.5..3.0
  noiseReductionLuma: number; // 0..100
  noiseReductionColor: number; // 0..100

  // Optics
  lensDistortion: number; // -100..100
  chromaticAberration: number; // -100..100

  // Crop & Geometry
  crop: CropGeometry;

  // Masks
  masks: MaskLayer[];
}

export type CopySectionKey =
  | 'filmLut'
  | 'exposure'
  | 'tone'
  | 'toneCurve'
  | 'whiteBalance'
  | 'color'
  | 'effects'
  | 'detail'
  | 'optics'
  | 'crop'
  | 'masks';

export interface CopySelectionState {
  filmLut: boolean;
  exposure: boolean;
  tone: boolean;
  toneCurve: boolean;
  whiteBalance: boolean;
  color: boolean;
  effects: boolean;
  detail: boolean;
  optics: boolean;
  crop: boolean;
  masks: boolean;
}

export interface FaceAnalysis {
  detected: boolean;
  boxCount: number;
  bounds: { x: number; y: number; w: number; h: number } | null;
  faceMedian: number;
  faceP90: number;
  faceP95: number;
  faceP15: number;
  faceBlownPct: number;
  faceShadowPct: number;
  itaDeg: number; // Individual Typology Angle
  skinCategory: 'fair' | 'medium' | 'tan' | 'deep' | 'unknown';
  condition: 'balanced' | 'underexposed' | 'overblown' | 'split-lit' | 'none';
  eyeOpenRatio: number; // 0..1 heuristic / FaceLandmarker
  shadowSkinCells: number;
  highlightRingCells: number;
}

export interface DarkObjectAnalysis {
  detected: boolean;
  clusterCount: number;
  rawFloor: number;
  projectedFloor: number;
  hazeRisk: number; // 0..1
  deepSkinNearBlack: boolean;
  recommendedBlacks: number;
}

export interface HistogramSkew {
  shadowRatio: [number, number, number]; // R,G,B at p25
  midtoneRatio: [number, number, number]; // R,G,B at p50
  highlightRatio: [number, number, number]; // R,G,B at p82
  consistency: number; // 0..1
}

export interface AutoWBResult {
  warmth: number;
  tint: number;
  kelvin: number;
  isOff: boolean;
  castLabel: string;
  confidence: number;
  faceCastDetected: boolean;
  histogramSkew: HistogramSkew;
  summary: string;
  signals: {
    shadesOfGrey: [number, number];
    whitePatch: [number, number];
    histogram: [number, number];
    skinAnchor: [number, number] | null;
  };
}

export interface AutoExposureResult {
  exposure: number;
  highlights: number;
  shadows: number;
  whites: number;
  blacks: number;
  contrast: number;
  safetyCeilingApplied: boolean;
  summary: string;
  reasons: string[];
}

export interface CVAnalysis {
  sharpness: number; // 0..100 Laplacian variance normalized
  motionBlur: number; // 0..100 directional anisotropy
  isBlurry: boolean;
  highlightClipPct: number;
  shadowClipPct: number;
  avgLuma: number;
  dynamicRange: number;
  sceneType: 'portrait' | 'landscape' | 'golden-hour' | 'night' | 'snow' | 'architecture' | 'vivid' | 'general';
  sceneTags: string[];
  dHash: string; // 64-bit hex perceptual hash
  face: FaceAnalysis;
  darkObjects: DarkObjectAnalysis;
  wb: AutoWBResult;
  autoExposure: AutoExposureResult;
  histogram: {
    r: Uint32Array;
    g: Uint32Array;
    b: Uint32Array;
    luma: Uint32Array;
  };
  analyzedAt: number;
}

export interface ExifData {
  camera: string;
  lens: string;
  focalLength: string;
  aperture: string;
  shutterSpeed: string;
  iso: number;
  capturedAt: string;
  dimensions: string;
  fileSize: string;
  format: string;
  colorSpace: string;
  isRaw: boolean;
}

export interface PhotoItem {
  id: string;
  filename: string;
  src: string;
  thumbnailSrc?: string;
  isRaw: boolean;
  rawMode: 'full-sensor' | 'match-preview';
  width: number;
  height: number;
  flag: FlagStatus;
  rating: number; // 0..5
  colorLabel: ColorLabel;
  critique: string;
  burstGroupId: string | null;
  exportedAt: number | null;
  isEdited: boolean;
  exif: ExifData;
  adjustments: Adjustments;
  cv: CVAnalysis | null;
  createdAt: number;
}

export type LLMProvider = 'ollama' | 'lmstudio' | 'openai-compat';

export interface LLMConfig {
  provider: LLMProvider;
  endpoint: string;
  visionModel: string;
  textModel: string;
  sendPreviewImage: boolean;
  temperature: number;
}

export interface LLMProposal {
  id: string;
  prompt: string;
  summary: string;
  changes: string[];
  patch: Partial<Adjustments>;
  beforeSnapshot: Adjustments;
  afterSnapshot: Adjustments;
  source: 'local-llm' | 'offline-planner';
  createdAt: number;
}

export interface UserPreset {
  id: string;
  name: string;
  category: string;
  adjustments: Partial<Adjustments>;
  createdAt: number;
}

export interface MaskPreset {
  id: string;
  name: string;
  adjustments: MaskLocalAdjustments;
}

export interface GradingPreset {
  id: string;
  name: string;
  grading: ColorGrading;
}

export interface CullCriteria {
  sharpPickMin: number; // >= this gets tack-sharp pick bonus (default 58)
  sharpBlurMax: number; // < this counts as blurry/soft (default 24)
  maxMotionBlur: number; // > this penalizes motion blur (default 55)
  checkEyesOpen: boolean; // penalize closed/soft eyes when face detected
  eyeOpenMin: number; // 0.3..0.95 (default 0.65)
  maxHighlightClipPct: number; // % (default 12)
  rejectOverblownFaces: boolean;
  flagWhiteBalanceCast: boolean;
  burstPreferSharpest: boolean;
  pickScoreMin: number; // >= this => Pick (default 62)
  rejectScoreMax: number; // < this => Reject (default 30)
  customRubric: string; // injected into Vision-LLM culling prompt
}

export interface CullCriterionLine {
  label: string;
  measured: string;
  status: 'pass' | 'warn' | 'fail' | 'info';
  delta: number;
}

export interface CullBreakdown {
  score: number;
  lines: CullCriterionLine[];
  source: 'local-llm' | 'cv-engine';
}
