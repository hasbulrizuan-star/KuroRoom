import {
  Adjustments,
  CVAnalysis,
  FilmProfileId,
  FlagStatus,
  LLMConfig,
  LLMProposal,
  PhotoItem,
} from './types';
import { clamp, cloneAdjustments, warmthToKelvin } from './toneMath';
import { FILM_PROFILES } from './profiles';

export interface LLMConnectionTestResult {
  ok: boolean;
  models: string[];
  message: string;
}

const VALID_PROFILES = new Set<FilmProfileId>(FILM_PROFILES.map((p) => p.id));

function normalizeEndpoint(endpoint: string): string {
  return endpoint.trim().replace(/\/+$/, '');
}

export async function testLocalLLMConnection(config: LLMConfig): Promise<LLMConnectionTestResult> {
  const base = normalizeEndpoint(config.endpoint);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);

  try {
    if (config.provider === 'ollama') {
      const res = await fetch(`${base}/api/tags`, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { models?: Array<{ name?: string }> };
      const models = (data.models || []).map((m) => m.name || '').filter(Boolean);
      return {
        ok: true,
        models,
        message: models.length > 0 ? `Connected to Ollama · ${models.length} models` : 'Connected to Ollama (no models pulled yet)',
      };
    } else {
      const res = await fetch(`${base}/v1/models`, { signal: controller.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { data?: Array<{ id?: string }> };
      const models = (data.data || []).map((m) => m.id || '').filter(Boolean);
      return {
        ok: true,
        models,
        message: models.length > 0 ? `Connected · ${models.length} models loaded` : 'Connected (no model loaded)',
      };
    }
  } catch (err) {
    const isAbort = err instanceof Error && err.name === 'AbortError';
    return {
      ok: false,
      models: [],
      message: isAbort
        ? 'Timed out reaching local server. Ensure Ollama/LM Studio is running with CORS enabled.'
        : `Unreachable at ${base}. Start Ollama or LM Studio locally.`,
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function encodeResizedPreviewBase64(src: string, maxDim = 512): Promise<string | null> {
  try {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Image load error'));
      img.src = src;
    });
    const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
    const w = Math.max(64, Math.round((img.naturalWidth || 512) * scale));
    const h = Math.max(64, Math.round((img.naturalHeight || 384) * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    return dataUrl.split(',')[1] || null;
  } catch {
    return null;
  }
}

function summarizeCVForPrompt(photo: PhotoItem): string {
  const cv = photo.cv;
  if (!cv) return `File: ${photo.filename}. CV telemetry unavailable.`;
  const parts = [
    `File: ${photo.filename} (${photo.isRaw ? 'RAW' : 'Raster'}, ${photo.width}x${photo.height})`,
    `Scene: ${cv.sceneType} [${cv.sceneTags.join(', ') || 'general'}]`,
    `Sharpness: ${cv.sharpness}/100, MotionBlur: ${cv.motionBlur}/100, Blurry: ${cv.isBlurry}`,
    `Exposure: avgLuma=${cv.avgLuma.toFixed(3)}, DR=${cv.dynamicRange}EV, HiClip=${cv.highlightClipPct}%, ShClip=${cv.shadowClipPct}%`,
    `WB Diagnosis: ${cv.wb.summary} (recommended warmth=${cv.wb.warmth}, tint=${cv.wb.tint}, conf=${cv.wb.confidence})`,
    `Auto Exposure suggestion: EV=${cv.autoExposure.exposure}, highlights=${cv.autoExposure.highlights}, shadows=${cv.autoExposure.shadows}, blacks=${cv.autoExposure.blacks}`,
  ];
  if (cv.face.detected) {
    parts.push(
      `Face: median=${cv.face.faceMedian.toFixed(3)}, p95=${cv.face.faceP95.toFixed(3)}, blown=${cv.face.faceBlownPct.toFixed(1)}%, shadow=${cv.face.faceShadowPct.toFixed(1)}%, ITA=${cv.face.itaDeg}deg (${cv.face.skinCategory}), condition=${cv.face.condition}`
    );
  }
  if (cv.darkObjects.detected) {
    parts.push(
      `DarkObjects: ${cv.darkObjects.clusterCount} clusters, rawFloor=${cv.darkObjects.rawFloor.toFixed(3)}, hazeRisk=${cv.darkObjects.hazeRisk.toFixed(2)}, deepSkinNearBlack=${cv.darkObjects.deepSkinNearBlack}`
    );
  }
  return parts.join('\n');
}

function extractJsonObject(text: string): Record<string, unknown> | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : text;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    return JSON.parse(candidate.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Validates and clamps any untrusted LLM JSON output strictly against the app schema.
 */
export function validateAndClampPatch(raw: Record<string, unknown>): {
  patch: Partial<Adjustments>;
  changes: string[];
  summary: string;
} {
  const src = (raw.patch && typeof raw.patch === 'object' ? raw.patch : raw) as Record<string, unknown>;
  const patch: Partial<Adjustments> = {};
  const changes: string[] = [];

  const num = (key: keyof Adjustments, min: number, max: number, label: string, unit = '') => {
    const val = src[key];
    if (typeof val === 'number' && Number.isFinite(val)) {
      const clamped = Math.round(clamp(val, min, max) * 100) / 100;
      (patch as Record<string, unknown>)[key] = clamped;
      changes.push(`${label} ${clamped >= 0 ? '+' : ''}${clamped}${unit}`);
    }
  };

  if (typeof src.profileId === 'string' && VALID_PROFILES.has(src.profileId as FilmProfileId)) {
    patch.profileId = src.profileId as FilmProfileId;
    const spec = FILM_PROFILES.find((p) => p.id === patch.profileId);
    changes.push(`Film profile → ${spec?.name || patch.profileId}`);
  }
  num('profileStrength', 0, 100, 'Profile strength', '%');
  num('exposure', -4, 4, 'Exposure', ' EV');
  num('contrast', -100, 100, 'Contrast');
  num('highlights', -100, 100, 'Highlights');
  num('shadows', -100, 100, 'Shadows');
  num('whites', -100, 100, 'Whites');
  num('blacks', -100, 100, 'Blacks');
  num('warmth', -100, 100, 'Warmth');
  num('tint', -100, 100, 'Tint');
  if (patch.warmth !== undefined) {
    patch.temperature = warmthToKelvin(patch.warmth);
  }
  num('vibrance', -100, 100, 'Vibrance');
  num('saturation', -100, 100, 'Saturation');
  if (typeof src.bw === 'boolean') {
    patch.bw = src.bw;
    changes.push(src.bw ? 'Switched to Black & White' : 'Switched to Color');
  }
  num('texture', -100, 100, 'Texture');
  num('clarity', -100, 100, 'Clarity');
  num('dehaze', -100, 100, 'Dehaze');
  num('grainAmount', 0, 100, 'Film grain');
  num('halation', 0, 100, 'Halation');
  num('bloom', 0, 100, 'Bloom');
  num('bokehAmount', 0, 100, 'Disc bokeh');
  num('vignetteAmount', -100, 100, 'Vignette');
  num('sharpenAmount', 0, 100, 'Sharpen');
  num('noiseReductionLuma', 0, 100, 'Luma NR');
  num('noiseReductionColor', 0, 100, 'Color NR');

  const summary =
    typeof raw.summary === 'string' && raw.summary.trim().length > 0
      ? raw.summary.trim()
      : changes.length > 0
        ? `Updated ${changes.length} darkroom parameters`
        : 'No adjustment changes proposed';

  return { patch, changes, summary };
}

function applyPatchToSnapshot(base: Adjustments, patch: Partial<Adjustments>): Adjustments {
  const next = cloneAdjustments(base);
  Object.assign(next, patch);
  return next;
}

/**
 * Deterministic offline CV-guided intent planner used ONLY when localhost LLM is unreachable.
 */
function buildOfflinePlan(photo: PhotoItem, prompt: string): {
  patch: Partial<Adjustments>;
  changes: string[];
  summary: string;
} {
  const lower = prompt.toLowerCase();
  const cv = photo.cv;
  const raw: Record<string, unknown> = {};

  if (/(fix|balance|wb|white balance|cast|blue|green|magenta|orange|tungsten)/.test(lower)) {
    raw.warmth = cv?.wb.warmth ?? 10;
    raw.tint = cv?.wb.tint ?? 0;
  }
  if (/(sky|highlight|blown|recover|bright|window|clip)/.test(lower)) {
    raw.highlights = cv?.autoExposure.highlights ? Math.min(-28, cv.autoExposure.highlights) : -46;
    raw.whites = -18;
  }
  if (/(shadow|lift|face|backlit|underexposed|open)/.test(lower)) {
    raw.shadows = cv?.autoExposure.shadows ? Math.max(24, cv.autoExposure.shadows) : 34;
    if (cv?.autoExposure.exposure) raw.exposure = cv.autoExposure.exposure;
  }
  if (/(black|jacket|deep|haze|punch|contrast|moody|anchor)/.test(lower)) {
    raw.blacks = cv?.darkObjects.recommendedBlacks ? Math.min(-18, cv.darkObjects.recommendedBlacks) : -26;
    raw.contrast = 12;
  }
  if (lower.includes('portra')) {
    raw.profileId = 'portra-400';
    raw.profileStrength = 75;
    raw.grainAmount = 14;
  } else if (lower.includes('chrome')) {
    raw.profileId = 'classic-chrome';
    raw.profileStrength = 80;
  } else if (lower.includes('velvia')) {
    raw.profileId = 'velvia-50';
    raw.profileStrength = 75;
  } else if (lower.includes('gold')) {
    raw.profileId = 'kodak-gold-200';
    raw.profileStrength = 80;
  } else if (lower.includes('cinestill') || lower.includes('800t') || lower.includes('halation')) {
    raw.profileId = 'cinestill-800t';
    raw.profileStrength = 85;
    raw.halation = 28;
  } else if (lower.includes('acros')) {
    raw.profileId = 'acros-100-ii';
    raw.profileStrength = 100;
    raw.bw = true;
  } else if (lower.includes('tri-x') || lower.includes('trix') || lower.includes('black and white') || lower.includes('b&w') || lower.includes('mono')) {
    raw.profileId = 'tri-x-400';
    raw.profileStrength = 100;
    raw.bw = true;
  } else if (lower.includes('nostalgic')) {
    raw.profileId = 'nostalgic-negative';
    raw.profileStrength = 80;
  }
  if (lower.includes('warm') || lower.includes('golden')) {
    raw.warmth = (typeof raw.warmth === 'number' ? raw.warmth : photo.adjustments.warmth) + 12;
  }
  if (lower.includes('cool') || lower.includes('cold')) {
    raw.warmth = (typeof raw.warmth === 'number' ? raw.warmth : photo.adjustments.warmth) - 12;
  }
  if (lower.includes('vignette')) raw.vignetteAmount = -28;
  if (lower.includes('bokeh') || lower.includes('depth')) raw.bokehAmount = 42;
  if (lower.includes('crisp') || lower.includes('sharp')) {
    raw.sharpenAmount = 24;
    raw.clarity = 12;
  }
  if (lower.includes('grain')) raw.grainAmount = 28;
  if (lower.includes('bloom') || lower.includes('glow')) raw.bloom = 26;
  if (lower.includes('dehaze')) raw.dehaze = 24;
  if (lower.includes('vibrant') || lower.includes('pop')) raw.vibrance = 22;

  // Fallback to smart auto-exposure + WB if prompt is general ("auto edit", "make it look good")
  if (Object.keys(raw).length === 0 && cv) {
    raw.exposure = cv.autoExposure.exposure;
    raw.highlights = cv.autoExposure.highlights;
    raw.shadows = cv.autoExposure.shadows;
    raw.blacks = cv.autoExposure.blacks;
    raw.contrast = cv.autoExposure.contrast;
    if (cv.wb.isOff) {
      raw.warmth = cv.wb.warmth;
      raw.tint = cv.wb.tint;
    }
  }

  const res = validateAndClampPatch({
    summary: 'Offline CV-guided edit plan (connect Ollama or LM Studio for live LLM reasoning)',
    patch: raw,
  });
  return res;
}

export async function runEditingCopilot(
  photo: PhotoItem,
  prompt: string,
  config: LLMConfig
): Promise<LLMProposal> {
  const beforeSnapshot = cloneAdjustments(photo.adjustments);
  const sysPrompt = `You are a precision colorist inside a linear-light RAW darkroom.
Return ONLY valid JSON with shape:
{"summary":"1-line explanation","patch":{"profileId":"natural|classic-chrome|velvia-50|portra-400|kodak-gold-200|cinestill-800t|acros-100-ii|tri-x-400|nostalgic-negative","profileStrength":0..100,"exposure":-4..4,"contrast":-100..100,"highlights":-100..100,"shadows":-100..100,"whites":-100..100,"blacks":-100..100,"warmth":-100..100,"tint":-100..100,"vibrance":-100..100,"saturation":-100..100,"bw":false,"texture":-100..100,"clarity":-100..100,"dehaze":-100..100,"grainAmount":0..100,"halation":0..100,"bloom":0..100,"bokehAmount":0..100,"vignetteAmount":-100..100,"sharpenAmount":0..100}}
Only include fields that should change. Keep skin natural and protect face highlights.`;

  const userMsg = `CV Telemetry:\n${summarizeCVForPrompt(photo)}\n\nCurrent profile: ${photo.adjustments.profileId}, EV=${photo.adjustments.exposure}, Warmth=${photo.adjustments.warmth}, Tint=${photo.adjustments.tint}\n\nUser request: ${prompt}`;

  const base = normalizeEndpoint(config.endpoint);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);

  try {
    const imgB64 = config.sendPreviewImage ? await encodeResizedPreviewBase64(photo.src, 512) : null;
    let rawText = '';

    if (config.provider === 'ollama') {
      const model = imgB64 ? config.visionModel : config.textModel;
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          stream: false,
          format: 'json',
          options: { temperature: config.temperature },
          messages: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content: userMsg, ...(imgB64 ? { images: [imgB64] } : {}) },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
      const json = (await res.json()) as { message?: { content?: string } };
      rawText = json.message?.content || '';
    } else {
      const model = imgB64 ? config.visionModel : config.textModel;
      const content = imgB64
        ? [
            { type: 'text', text: userMsg },
            { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imgB64}` } },
          ]
        : userMsg;
      const res = await fetch(`${base}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature: config.temperature,
          messages: [
            { role: 'system', content: sysPrompt },
            { role: 'user', content },
          ],
        }),
      });
      if (!res.ok) throw new Error(`Local LLM HTTP ${res.status}`);
      const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      rawText = json.choices?.[0]?.message?.content || '';
    }

    const parsed = extractJsonObject(rawText);
    if (!parsed) throw new Error('LLM returned non-JSON response');
    const validated = validateAndClampPatch(parsed);
    const afterSnapshot = applyPatchToSnapshot(beforeSnapshot, validated.patch);

    return {
      id: `prop_${Date.now()}`,
      prompt,
      summary: validated.summary,
      changes: validated.changes,
      patch: validated.patch,
      beforeSnapshot,
      afterSnapshot,
      source: 'local-llm',
      createdAt: Date.now(),
    };
  } catch {
    // Graceful transparent offline CV-guided fallback
    const plan = buildOfflinePlan(photo, prompt);
    const afterSnapshot = applyPatchToSnapshot(beforeSnapshot, plan.patch);
    return {
      id: `prop_${Date.now()}`,
      prompt,
      summary: plan.summary,
      changes: plan.changes,
      patch: plan.patch,
      beforeSnapshot,
      afterSnapshot,
      source: 'offline-planner',
      createdAt: Date.now(),
    };
  } finally {
    clearTimeout(timer);
  }
}

export interface CullDecision {
  flag: FlagStatus;
  rating: number;
  critique: string;
  colorLabel: PhotoItem['colorLabel'];
  source: 'local-llm' | 'cv-engine';
}

export function evaluatePhotoCullCV(photo: PhotoItem, allPhotos: PhotoItem[]): CullDecision {
  const cv = photo.cv;
  if (!cv) {
    return { flag: 'none', rating: 2, critique: 'Pending CV analysis', colorLabel: 'none', source: 'cv-engine' };
  }

  let score = 50;
  const notes: string[] = [];

  if (cv.isBlurry) {
    score -= 34;
    notes.push(`motion blur (${cv.sharpness}/100)`);
  } else if (cv.sharpness >= 62) {
    score += 24;
    notes.push('tack sharp');
  } else if (cv.sharpness >= 42) {
    score += 10;
    notes.push('sharp');
  }

  if (cv.face.detected) {
    if (cv.face.eyeOpenRatio >= 0.72) {
      score += 12;
      notes.push('eyes open');
    } else if (cv.face.eyeOpenRatio < 0.5) {
      score -= 18;
      notes.push('soft/closed eyes');
    }
    if (cv.face.condition === 'overblown') {
      score -= 14;
      notes.push('overblown face');
    } else if (cv.face.condition === 'split-lit') {
      score += 4;
      notes.push('split-lit portrait');
    }
  }

  if (cv.highlightClipPct > 12) {
    score -= 10;
    notes.push('heavy highlight clip');
  }

  if (cv.wb.faceCastDetected) {
    notes.push(`${cv.wb.castLabel.toLowerCase()} on face`);
  } else if (cv.wb.isOff) {
    notes.push(cv.wb.castLabel.toLowerCase());
  }

  // Burst rank boost for sharpest frame
  if (photo.burstGroupId) {
    const group = allPhotos.filter((p) => p.burstGroupId === photo.burstGroupId && p.cv);
    if (group.length > 1) {
      const best = group.reduce((a, b) => ((a.cv?.sharpness || 0) >= (b.cv?.sharpness || 0) ? a : b));
      if (best.id === photo.id) {
        score += 15;
        notes.unshift('Sharpest frame in burst');
      } else {
        score -= 8;
        notes.unshift('Alternate burst frame');
      }
    }
  }

  const rating = clamp(Math.round(score / 18), 1, 5);
  const flag: FlagStatus = score >= 62 ? 'pick' : score < 32 ? 'reject' : 'none';
  const colorLabel: PhotoItem['colorLabel'] =
    flag === 'pick' ? 'green' : flag === 'reject' ? 'red' : cv.wb.faceCastDetected ? 'yellow' : 'none';

  const prefix = flag === 'reject' ? 'Reject: ' : '';
  const critique = prefix + (notes.slice(0, 3).join(', ') || 'Balanced exposure and tone');
  return { flag, rating, critique: critique.charAt(0).toUpperCase() + critique.slice(1), colorLabel, source: 'cv-engine' };
}

export async function runPhotoCullWithLLM(
  photo: PhotoItem,
  allPhotos: PhotoItem[],
  config: LLMConfig
): Promise<CullDecision> {
  const cvDecision = evaluatePhotoCullCV(photo, allPhotos);
  const base = normalizeEndpoint(config.endpoint);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);

  try {
    const imgB64 = config.sendPreviewImage ? await encodeResizedPreviewBase64(photo.src, 384) : null;
    const prompt = `Inspect this photo for pro culling. Telemetry:\n${summarizeCVForPrompt(photo)}\n\nRespond ONLY JSON: {"flag":"pick|none|reject","rating":1..5,"critique":"concise 1-line reason"}`;
    let text = '';
    if (config.provider === 'ollama') {
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: imgB64 ? config.visionModel : config.textModel,
          stream: false,
          format: 'json',
          messages: [{ role: 'user', content: prompt, ...(imgB64 ? { images: [imgB64] } : {}) }],
        }),
      });
      if (!res.ok) throw new Error('offline');
      const json = (await res.json()) as { message?: { content?: string } };
      text = json.message?.content || '';
    } else {
      const res = await fetch(`${base}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          model: imgB64 ? config.visionModel : config.textModel,
          messages: [
            {
              role: 'user',
              content: imgB64
                ? [
                    { type: 'text', text: prompt },
                    { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${imgB64}` } },
                  ]
                : prompt,
            },
          ],
        }),
      });
      if (!res.ok) throw new Error('offline');
      const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
      text = json.choices?.[0]?.message?.content || '';
    }

    const parsed = extractJsonObject(text);
    if (!parsed) return cvDecision;
    const flag: FlagStatus =
      parsed.flag === 'pick' || parsed.flag === 'reject' || parsed.flag === 'none'
        ? parsed.flag
        : cvDecision.flag;
    const rating =
      typeof parsed.rating === 'number' ? Math.round(clamp(parsed.rating, 1, 5)) : cvDecision.rating;
    const critique =
      typeof parsed.critique === 'string' && parsed.critique.trim().length > 0
        ? parsed.critique.trim().slice(0, 120)
        : cvDecision.critique;
    return {
      flag,
      rating,
      critique,
      colorLabel: flag === 'pick' ? 'green' : flag === 'reject' ? 'red' : cvDecision.colorLabel,
      source: 'local-llm',
    };
  } catch {
    return cvDecision;
  } finally {
    clearTimeout(timer);
  }
}
