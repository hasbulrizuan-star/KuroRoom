import {
  CopySelectionState,
  CullCriteria,
  GradingPreset,
  LLMConfig,
  MaskPreset,
  PhotoItem,
  UserPreset,
} from './types';
import { DEFAULT_COPY_SELECTION } from './toneMath';
import { DEFAULT_GRADING_PRESETS, DEFAULT_MASK_PRESETS } from './profiles';

const DB_NAME = 'kuro_room_catalog_v1';
const DB_VERSION = 1;
const STORE_PHOTOS = 'photos';
const STORE_KV = 'kv';

const LS_LLM = 'kuro_llm_config_v1';
const LS_COPY_SEL = 'kuro_copy_selection_v1';
const LS_USER_PRESETS = 'kuro_user_presets_v1';
const LS_MASK_PRESETS = 'kuro_mask_presets_v1';
const LS_GRADING_PRESETS = 'kuro_grading_presets_v1';
const LS_CULL_CRITERIA = 'kuro_cull_criteria_v1';

export const DEFAULT_CULL_CRITERIA: CullCriteria = {
  sharpPickMin: 58,
  sharpBlurMax: 24,
  maxMotionBlur: 55,
  checkEyesOpen: true,
  eyeOpenMin: 0.65,
  maxHighlightClipPct: 12,
  rejectOverblownFaces: true,
  flagWhiteBalanceCast: true,
  burstPreferSharpest: true,
  pickScoreMin: 62,
  rejectScoreMax: 30,
  customRubric: 'Prioritize tack-sharp eyes, clean skin highlights, flattering expression, and reject duplicates or motion-blurred frames.',
};

export const DEFAULT_LLM_CONFIG: LLMConfig = {
  provider: 'ollama',
  endpoint: 'http://localhost:11434',
  visionModel: 'qwen2.5-vl:7b',
  textModel: 'qwen2.5-vl:7b',
  sendPreviewImage: true,
  temperature: 0.2,
};

function openCatalogDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PHOTOS)) {
        db.createObjectStore(STORE_PHOTOS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function savePhotosToCatalog(photos: PhotoItem[]): Promise<void> {
  try {
    const db = await openCatalogDB();
    const tx = db.transaction(STORE_PHOTOS, 'readwrite');
    const store = tx.objectStore(STORE_PHOTOS);
    // Keep serializable sidecar records (skip large transient Uint8Arrays? IndexedDB handles them natively!)
    for (const p of photos) {
      // Never persist ephemeral object URLs if not data/bundled path
      if (p.src.startsWith('blob:')) continue;
      store.put(p);
    }
    await new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // IndexedDB unavailable in private iframe sandboxes
  }
}

export async function saveSinglePhotoRecipe(photo: PhotoItem): Promise<void> {
  if (photo.src.startsWith('blob:')) return;
  try {
    const db = await openCatalogDB();
    const tx = db.transaction(STORE_PHOTOS, 'readwrite');
    tx.objectStore(STORE_PHOTOS).put(photo);
  } catch {
    // silent fallback
  }
}

export async function loadCatalogPhotos(): Promise<PhotoItem[] | null> {
  try {
    const db = await openCatalogDB();
    const tx = db.transaction(STORE_PHOTOS, 'readonly');
    const req = tx.objectStore(STORE_PHOTOS).getAll();
    const rows = await new Promise<PhotoItem[]>((resolve, reject) => {
      req.onsuccess = () => resolve((req.result as PhotoItem[]) || []);
      req.onerror = () => reject(req.error);
    });
    return rows.length > 0 ? rows : null;
  } catch {
    return null;
  }
}

export async function clearCatalogDB(): Promise<void> {
  try {
    const db = await openCatalogDB();
    const tx = db.transaction([STORE_PHOTOS, STORE_KV], 'readwrite');
    tx.objectStore(STORE_PHOTOS).clear();
    tx.objectStore(STORE_KV).clear();
  } catch {
    // silent fallback
  }
}

export function loadLLMConfig(): LLMConfig {
  try {
    const raw = localStorage.getItem(LS_LLM);
    if (!raw) return DEFAULT_LLM_CONFIG;
    return { ...DEFAULT_LLM_CONFIG, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_LLM_CONFIG;
  }
}

export function saveLLMConfig(cfg: LLMConfig): void {
  try {
    localStorage.setItem(LS_LLM, JSON.stringify(cfg));
  } catch {
    // ignore storage quota
  }
}

export function loadCopySelection(): CopySelectionState {
  try {
    const raw = localStorage.getItem(LS_COPY_SEL);
    if (!raw) return DEFAULT_COPY_SELECTION;
    return { ...DEFAULT_COPY_SELECTION, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_COPY_SELECTION;
  }
}

export function saveCopySelection(sel: CopySelectionState): void {
  try {
    localStorage.setItem(LS_COPY_SEL, JSON.stringify(sel));
  } catch {
    // ignore
  }
}

export function loadUserPresets(): UserPreset[] {
  try {
    const raw = localStorage.getItem(LS_USER_PRESETS);
    if (!raw) return [];
    return JSON.parse(raw) as UserPreset[];
  } catch {
    return [];
  }
}

export function saveUserPresets(presets: UserPreset[]): void {
  try {
    localStorage.setItem(LS_USER_PRESETS, JSON.stringify(presets));
  } catch {
    // ignore
  }
}

export function loadMaskPresets(): MaskPreset[] {
  try {
    const raw = localStorage.getItem(LS_MASK_PRESETS);
    if (!raw) return DEFAULT_MASK_PRESETS;
    const parsed = JSON.parse(raw) as MaskPreset[];
    return parsed.length > 0 ? parsed : DEFAULT_MASK_PRESETS;
  } catch {
    return DEFAULT_MASK_PRESETS;
  }
}

export function saveMaskPresets(presets: MaskPreset[]): void {
  try {
    localStorage.setItem(LS_MASK_PRESETS, JSON.stringify(presets));
  } catch {
    // ignore
  }
}

export function loadGradingPresets(): GradingPreset[] {
  try {
    const raw = localStorage.getItem(LS_GRADING_PRESETS);
    if (!raw) return DEFAULT_GRADING_PRESETS;
    const parsed = JSON.parse(raw) as GradingPreset[];
    return parsed.length > 0 ? parsed : DEFAULT_GRADING_PRESETS;
  } catch {
    return DEFAULT_GRADING_PRESETS;
  }
}

export function saveGradingPresets(presets: GradingPreset[]): void {
  try {
    localStorage.setItem(LS_GRADING_PRESETS, JSON.stringify(presets));
  } catch {
    // ignore
  }
}

export function loadCullCriteria(): CullCriteria {
  try {
    const raw = localStorage.getItem(LS_CULL_CRITERIA);
    if (!raw) return { ...DEFAULT_CULL_CRITERIA };
    return { ...DEFAULT_CULL_CRITERIA, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_CULL_CRITERIA };
  }
}

export function saveCullCriteria(criteria: CullCriteria): void {
  try {
    localStorage.setItem(LS_CULL_CRITERIA, JSON.stringify(criteria));
  } catch {
    // ignore
  }
}
