import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Undo2,
  Redo2,
  Copy,
  ClipboardPaste,
  PanelRightClose,
  PanelRightOpen,
  Star,
  Check,
  X,
  SlidersHorizontal,
} from 'lucide-react';
import {
  Adjustments,
  CopySelectionState,
  CullCriteria,
  CustomLut,
  FilmProfileId,
  FlagStatus,
  GradingPreset,
  LLMConfig,
  LLMProposal,
  MaskLayer,
  MaskPreset,
  MaskTargetId,
  PhotoItem,
  UserPreset,
} from './engine/types';
import {
  applySelectiveCopy,
  cloneAdjustments,
  createDefaultAdjustments,
  hasAnyEdits,
  warmthToKelvin,
} from './engine/toneMath';
import { parseCubeLut } from './engine/profiles';
import { analyzeImageCV, groupBurstSequences } from './engine/cvAnalysis';
import { createMaskLayer, generateMaskRaster } from './engine/masking';
import {
  clearCatalogDB,
  loadCatalogPhotos,
  loadCopySelection,
  loadCullCriteria,
  loadGradingPresets,
  loadLLMConfig,
  loadMaskPresets,
  loadUserPresets,
  saveCopySelection,
  saveCullCriteria,
  saveGradingPresets,
  saveLLMConfig,
  saveMaskPresets,
  savePhotosToCatalog,
  saveSinglePhotoRecipe,
  saveUserPresets,
} from './engine/catalogDb';
import {
  evaluatePhotoCullCV,
  runEditingCopilot,
  runPhotoCullWithLLM,
  testLocalLLMConnection,
} from './engine/localLlm';
import { ExportProgress, ExportSettings, runMultiThreadedExport } from './engine/exportPool';
import { decodeRawBatchParallel } from './engine/rawDecoder';
import { buildInitialCatalog } from './engine/sampleCatalog';
import { CanvasViewer } from './components/CanvasViewer';
import { InspectorPanel } from './components/InspectorPanel';
import { CopilotBar } from './components/CopilotBar';
import { LibraryFilter, LibraryGrid } from './components/LibraryGrid';
import { Filmstrip } from './components/Filmstrip';
import { CullCriteriaModal, ExportModal, LLMSettingsDrawer, SelectiveCopyModal } from './components/Modals';

type ViewMode = 'library' | 'develop';

const RAW_EXT_RE = /\.(dng|arw|cr2|cr3|nef|raf|orf|rw2|pef)$/i;

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

async function decodeImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image load error'));
    img.src = src;
  });
}

async function rasterizeImageData(src: string, maxDim = 320): Promise<ImageData> {
  const img = await decodeImageElement(src);
  const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(32, Math.round((img.naturalWidth || 320) * scale));
  const h = Math.max(32, Math.round((img.naturalHeight || 240) * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  return ctx.getImageData(0, 0, w, h);
}

export default function App() {
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [view, setView] = useState<ViewMode>('develop');
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [minStars, setMinStars] = useState(0);
  const [inspectorOpen, setInspectorOpen] = useState(true);

  // Undo / Redo per active editing session
  const [undoStack, setUndoStack] = useState<Adjustments[]>([]);
  const [redoStack, setRedoStack] = useState<Adjustments[]>([]);
  const committedSnapshotRef = useRef<Adjustments | null>(null);

  // Viewer & tools state
  const [liveHistogram, setLiveHistogram] = useState<{
    r: Uint32Array;
    g: Uint32Array;
    b: Uint32Array;
    luma: Uint32Array;
  } | null>(null);
  const [showClipHigh, setShowClipHigh] = useState(false);
  const [showClipLow, setShowClipLow] = useState(false);
  const [showBeforeHold, setShowBeforeHold] = useState(false);
  const [eyedropperActive, setEyedropperActive] = useState(false);

  // Masks & Brush
  const [activeMaskId, setActiveMaskId] = useState<string | null>(null);
  const [showMaskOverlay, setShowMaskOverlay] = useState(false);
  const [brushMode, setBrushMode] = useState(false);
  const [brushSize, setBrushSize] = useState(0.1);
  const [brushFeather, setBrushFeather] = useState(0.55);
  const [brushFlow, setBrushFlow] = useState(0.8);
  const [brushErase, setBrushErase] = useState(false);

  // Custom LUTs & Presets
  const [customLuts, setCustomLuts] = useState<CustomLut[]>([]);
  const [userPresets, setUserPresets] = useState<UserPreset[]>(() => loadUserPresets());
  const [maskPresets, setMaskPresets] = useState<MaskPreset[]>(() => loadMaskPresets());
  const [gradingPresets, setGradingPresets] = useState<GradingPreset[]>(() => loadGradingPresets());

  // Copy/Paste
  const [copySelection, setCopySelection] = useState<CopySelectionState>(() => loadCopySelection());
  const [copiedSource, setCopiedSource] = useState<PhotoItem | null>(null);
  const [copyModalOpen, setCopyModalOpen] = useState(false);

  // Local LLM & Copilot
  const [llmConfig, setLlmConfig] = useState<LLMConfig>(() => loadLLMConfig());
  const [llmStatus, setLlmStatus] = useState<'unknown' | 'online' | 'offline'>('unknown');
  const [llmDrawerOpen, setLlmDrawerOpen] = useState(false);
  const [cullCriteria, setCullCriteria] = useState<CullCriteria>(() => loadCullCriteria());
  const [cullCriteriaOpen, setCullCriteriaOpen] = useState(false);
  const [copilotBusy, setCopilotBusy] = useState(false);
  const [proposal, setProposal] = useState<LLMProposal | null>(null);
  const [previewingBefore, setPreviewingBefore] = useState(false);

  // Export Modal
  const [exportOpen, setExportOpen] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null);
  const exportAbortRef = useRef<AbortController | null>(null);

  // Status banner
  const [notice, setNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const flashNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => {
      setNotice((prev) => (prev === msg ? null : prev));
    }, 4500);
  }, []);

  // ---------- Bootstrap Catalog & Analyze On-Device CV ----------
  useEffect(() => {
    let alive = true;
    (async () => {
      const saved = await loadCatalogPhotos();
      const initial = saved && saved.length > 0 ? saved : buildInitialCatalog();
      if (!alive) return;
      setPhotos(initial);
      setActiveId(initial[0]?.id || null);

      // Run fast on-device CV telemetry for any unanalyzed photo
      const analyzed = await Promise.all(
        initial.map(async (p) => {
          if (p.cv) return p;
          try {
            const cv = await analyzeImageCV(p.src);
            return { ...p, cv };
          } catch {
            return p;
          }
        })
      );
      if (!alive) return;
      const groups = groupBurstSequences(analyzed);
      const withBursts = analyzed.map((p) => {
        let burstGroupId = p.burstGroupId;
        groups.forEach((members, gid) => {
          if (members.includes(p.id)) burstGroupId = gid;
        });
        return { ...p, burstGroupId };
      });
      setPhotos(withBursts);
      savePhotosToCatalog(withBursts);
    })();

    // Quick silent probe for local Ollama/LM Studio (gracefully ignored if offline)
    testLocalLLMConnection(loadLLMConfig())
      .then((res) => setLlmStatus(res.ok ? 'online' : 'offline'))
      .catch(() => setLlmStatus('offline'));

    return () => {
      alive = false;
    };
  }, []);

  const activePhoto = useMemo(
    () => photos.find((p) => p.id === activeId) || photos[0] || null,
    [photos, activeId]
  );

  useEffect(() => {
    if (activePhoto) {
      committedSnapshotRef.current = cloneAdjustments(activePhoto.adjustments);
      setUndoStack([]);
      setRedoStack([]);
      setProposal(null);
      setPreviewingBefore(false);
      setActiveMaskId(activePhoto.adjustments.masks[0]?.id || null);
      setBrushMode(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePhoto?.id]);

  const burstGroups = useMemo(() => groupBurstSequences(photos), [photos]);

  const filteredPhotos = useMemo(() => {
    return photos.filter((p) => {
      if (minStars > 0 && p.rating < minStars) return false;
      switch (filter) {
        case 'raw':
          return p.isRaw;
        case 'picked':
          return p.flag === 'pick';
        case 'rejected':
          return p.flag === 'reject';
        case 'unedited':
          return !p.isEdited;
        case 'exported':
          return Boolean(p.exportedAt);
        case 'blur':
          return Boolean(p.cv?.isBlurry);
        case 'cast':
          return Boolean(p.cv?.wb.isOff);
        default:
          return true;
      }
    });
  }, [photos, filter, minStars]);

  // ---------- Photo Adjustment Mutators with Undo/Redo ----------
  const applyLiveAdjustments = useCallback(
    (next: Adjustments) => {
      if (!activePhoto) return;
      const edited = hasAnyEdits(next);
      setPhotos((prev) =>
        prev.map((p) => (p.id === activePhoto.id ? { ...p, adjustments: next, isEdited: edited } : p))
      );
    },
    [activePhoto]
  );

  const commitAdjustments = useCallback(
    (explicitNext?: Adjustments) => {
      if (!activePhoto) return;
      const next = explicitNext || activePhoto.adjustments;
      if (committedSnapshotRef.current) {
        setUndoStack((u) => [...u.slice(-29), cloneAdjustments(committedSnapshotRef.current!)]);
        setRedoStack([]);
      }
      committedSnapshotRef.current = cloneAdjustments(next);
      const updatedPhoto: PhotoItem = {
        ...activePhoto,
        adjustments: next,
        isEdited: hasAnyEdits(next),
      };
      setPhotos((prev) => prev.map((p) => (p.id === activePhoto.id ? updatedPhoto : p)));
      saveSinglePhotoRecipe(updatedPhoto);
    },
    [activePhoto]
  );

  const handleUndo = useCallback(() => {
    if (!activePhoto || undoStack.length === 0) return;
    const prevAdj = undoStack[undoStack.length - 1];
    setRedoStack((r) => [...r, cloneAdjustments(activePhoto.adjustments)]);
    setUndoStack((u) => u.slice(0, -1));
    committedSnapshotRef.current = cloneAdjustments(prevAdj);
    const updated = { ...activePhoto, adjustments: prevAdj, isEdited: hasAnyEdits(prevAdj) };
    setPhotos((prev) => prev.map((p) => (p.id === activePhoto.id ? updated : p)));
    saveSinglePhotoRecipe(updated);
  }, [activePhoto, undoStack]);

  const handleRedo = useCallback(() => {
    if (!activePhoto || redoStack.length === 0) return;
    const nextAdj = redoStack[redoStack.length - 1];
    setUndoStack((u) => [...u, cloneAdjustments(activePhoto.adjustments)]);
    setRedoStack((r) => r.slice(0, -1));
    committedSnapshotRef.current = cloneAdjustments(nextAdj);
    const updated = { ...activePhoto, adjustments: nextAdj, isEdited: hasAnyEdits(nextAdj) };
    setPhotos((prev) => prev.map((p) => (p.id === activePhoto.id ? updated : p)));
    saveSinglePhotoRecipe(updated);
  }, [activePhoto, redoStack]);

  // ---------- Auto Exposure & Auto WB ----------
  const handleAutoTone = useCallback(() => {
    if (!activePhoto?.cv) return;
    const ae = activePhoto.cv.autoExposure;
    const next: Adjustments = {
      ...cloneAdjustments(activePhoto.adjustments),
      exposure: ae.exposure,
      highlights: ae.highlights,
      shadows: ae.shadows,
      whites: ae.whites,
      blacks: ae.blacks,
      contrast: ae.contrast,
    };
    commitAdjustments(next);
    flashNotice(`Auto Tone: ${ae.summary}`);
  }, [activePhoto, commitAdjustments, flashNotice]);

  const handleAutoWB = useCallback(() => {
    if (!activePhoto?.cv) return;
    const wb = activePhoto.cv.wb;
    const next: Adjustments = {
      ...cloneAdjustments(activePhoto.adjustments),
      warmth: wb.warmth,
      tint: wb.tint,
      temperature: wb.kelvin,
    };
    commitAdjustments(next);
    flashNotice(`Auto WB: ${wb.summary}`);
  }, [activePhoto, commitAdjustments, flashNotice]);

  const handleResetActive = useCallback(() => {
    if (!activePhoto) return;
    commitAdjustments(createDefaultAdjustments());
    setActiveMaskId(null);
    flashNotice(`Reset edits on ${activePhoto.filename}`);
  }, [activePhoto, commitAdjustments, flashNotice]);

  // ---------- Batch Studio Actions ----------
  const targetBatchIds = useCallback(() => {
    if (selectedIds.size > 0) return Array.from(selectedIds);
    return filteredPhotos.map((p) => p.id);
  }, [selectedIds, filteredPhotos]);

  const runBatchAutoTone = useCallback(
    (ids: string[]) => {
      let adjusted = 0;
      let balanced = 0;
      setPhotos((prev) => {
        const next = prev.map((p) => {
          if (!ids.includes(p.id) || !p.cv) return p;
          const ae = p.cv.autoExposure;
          if (Math.abs(ae.exposure) < 0.06 && Math.abs(ae.highlights) < 5 && Math.abs(ae.shadows) < 5 && Math.abs(ae.blacks) < 5) {
            balanced++;
            return p;
          }
          adjusted++;
          const adj: Adjustments = {
            ...cloneAdjustments(p.adjustments),
            exposure: ae.exposure,
            highlights: ae.highlights,
            shadows: ae.shadows,
            whites: ae.whites,
            blacks: ae.blacks,
            contrast: ae.contrast,
          };
          return { ...p, adjustments: adj, isEdited: hasAnyEdits(adj) };
        });
        savePhotosToCatalog(next);
        return next;
      });
      flashNotice(`Auto Tone: ${adjusted} adjusted · ${balanced} already balanced`);
    },
    [flashNotice]
  );

  const runBatchAutoWB = useCallback(
    (ids: string[]) => {
      let fixed = 0;
      let balanced = 0;
      setPhotos((prev) => {
        const next = prev.map((p) => {
          if (!ids.includes(p.id) || !p.cv) return p;
          const wb = p.cv.wb;
          if (!wb.isOff) {
            balanced++;
            return p;
          }
          fixed++;
          const adj: Adjustments = {
            ...cloneAdjustments(p.adjustments),
            warmth: wb.warmth,
            tint: wb.tint,
            temperature: wb.kelvin,
          };
          return { ...p, adjustments: adj, isEdited: hasAnyEdits(adj) };
        });
        savePhotosToCatalog(next);
        return next;
      });
      flashNotice(`Auto WB: ${fixed} fixed · ${balanced} already balanced`);
    },
    [flashNotice]
  );

  const handleBatchAICull = useCallback(async (overrideCriteria?: CullCriteria) => {
    const activeCriteria = overrideCriteria || cullCriteria;
    const ids = targetBatchIds();
    flashNotice(`Analyzing ${ids.length} photo(s)...`);
    let picks = 0;
    let rejects = 0;
    const updates = new Map<string, { flag: FlagStatus; rating: number; critique: string; colorLabel: PhotoItem['colorLabel'] }>();
    for (const id of ids) {
      const photo = photos.find((p) => p.id === id);
      if (!photo) continue;
      const decision =
        llmStatus === 'online'
          ? await runPhotoCullWithLLM(photo, photos, llmConfig, activeCriteria)
          : evaluatePhotoCullCV(photo, photos, activeCriteria);
      if (decision.flag === 'pick') picks++;
      if (decision.flag === 'reject') rejects++;
      updates.set(id, decision);
    }
    setPhotos((prev) => {
      const next = prev.map((p) => {
        const u = updates.get(p.id);
        return u ? { ...p, flag: u.flag, rating: u.rating, critique: u.critique, colorLabel: u.colorLabel } : p;
      });
      savePhotosToCatalog(next);
      return next;
    });
    flashNotice(`AI Cull complete: ${picks} picked · ${rejects} rejected`);
  }, [targetBatchIds, photos, llmStatus, llmConfig, cullCriteria, flashNotice]);

  const handleSelectBestFromBursts = useCallback(() => {
    if (burstGroups.size === 0) return;
    const bestIds = new Set<string>();
    const otherIds = new Set<string>();
    burstGroups.forEach((members) => {
      const groupPhotos = photos.filter((p) => members.includes(p.id));
      if (groupPhotos.length < 2) return;
      const best = groupPhotos.reduce((a, b) =>
        (a.cv?.sharpness || 0) >= (b.cv?.sharpness || 0) ? a : b
      );
      bestIds.add(best.id);
      groupPhotos.forEach((p) => {
        if (p.id !== best.id) otherIds.add(p.id);
      });
    });
    setPhotos((prev) => {
      const next = prev.map((p) => {
        if (bestIds.has(p.id)) {
          return { ...p, flag: 'pick' as FlagStatus, rating: Math.max(4, p.rating), critique: 'Sharpest frame in burst' };
        }
        if (otherIds.has(p.id)) {
          return { ...p, flag: 'none' as FlagStatus, critique: 'Alternate frame in burst' };
        }
        return p;
      });
      savePhotosToCatalog(next);
      return next;
    });
    flashNotice(`Picked sharpest frame from ${bestIds.size} burst group(s)`);
  }, [burstGroups, photos, flashNotice]);

  // ---------- Import Files / Drag-and-Drop ----------
  const handleImportFiles = useCallback(
    async (files: FileList | File[]) => {
      const list = Array.from(files);
      const valid = list.filter((f) => f.type.startsWith('image/') || RAW_EXT_RE.test(f.name));
      if (valid.length === 0) {
        flashNotice('No supported image or RAW files found.');
        return;
      }
      const tStart = performance.now();
      const rawFiles = valid.filter((f) => RAW_EXT_RE.test(f.name));
      const rasterFiles = valid.filter((f) => !RAW_EXT_RE.test(f.name));
      const cores = Math.max(1, navigator.hardwareConcurrency || 4);

      let importedCount = 0;
      let lastError = '';

      const addDecodedItem = async (
        file: File,
        url: string,
        width: number,
        height: number,
        isRaw: boolean,
        parsedExif: Partial<PhotoItem['exif']>,
        elapsedMs?: number,
        rotate90: 0 | 1 | 2 | 3 = 0
      ) => {
        const ext = (file.name.split('.').pop() || 'IMG').toUpperCase();
        const itemId = `imp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const initAdj = createDefaultAdjustments();
        if (rotate90 !== 0) {
          initAdj.crop.rotate90 = rotate90;
        }
        const placeholder: PhotoItem = {
          id: itemId,
          filename: file.name,
          src: url,
          isRaw,
          rawMode: 'match-preview',
          width,
          height,
          flag: 'none',
          rating: 0,
          colorLabel: 'none',
          critique: elapsedMs ? `Decoded in ${elapsedMs}ms · analyzing CV...` : 'Analyzing CV...',
          burstGroupId: null,
          exportedAt: null,
          isEdited: false,
          exif: {
            camera: parsedExif.camera || (isRaw ? `${ext} Camera` : 'Imported'),
            lens: parsedExif.lens || '—',
            focalLength: parsedExif.focalLength || '—',
            aperture: parsedExif.aperture || '—',
            shutterSpeed: parsedExif.shutterSpeed || '—',
            iso: parsedExif.iso || 100,
            capturedAt:
              parsedExif.capturedAt ||
              new Date(file.lastModified).toISOString().slice(0, 19).replace('T', ' '),
            dimensions: `${width} × ${height}`,
            fileSize: formatBytes(file.size),
            format: ext,
            colorSpace: isRaw ? 'Linear Rec.709' : 'sRGB',
            isRaw,
          },
          adjustments: initAdj,
          cv: null,
          createdAt: Date.now(),
        };

        // Stream into UI immediately before CV runs so preview appears with zero lag
        setPhotos((prev) => [placeholder, ...prev]);
        setActiveId((prev) => prev || itemId);
        importedCount++;

        // Run on-device CV telemetry in background right after display
        try {
          const cv = await analyzeImageCV(url);
          setPhotos((prev) =>
            prev.map((p) => (p.id === itemId ? { ...p, cv, critique: cv.wb.summary } : p))
          );
        } catch {
          // leave preview visible
        }
      };

      // 1. Decode all raster images concurrently
      const rasterTask = Promise.all(
        rasterFiles.map(async (file) => {
          const url = URL.createObjectURL(file);
          try {
            const img = await decodeImageElement(url);
            await addDecodedItem(
              file,
              url,
              img.naturalWidth || 1200,
              img.naturalHeight || 900,
              false,
              {}
            );
          } catch (err) {
            URL.revokeObjectURL(url);
            lastError = err instanceof Error ? err.message : `Could not decode ${file.name}`;
          }
        })
      );

      // 2. Decode all RAW files across full CPU Web Worker pool in parallel
      const rawTask =
        rawFiles.length > 0
          ? (() => {
              flashNotice(
                `Extracting ${rawFiles.length} RAW preview(s) across ${Math.min(cores, rawFiles.length)} CPU thread(s)...`
              );
              return decodeRawBatchParallel(rawFiles, (file, result, error) => {
                if (result) {
                  void addDecodedItem(
                    file,
                    result.objectUrl,
                    result.width,
                    result.height,
                    true,
                    result.exif,
                    result.elapsedMs,
                    result.rotate90
                  );
                } else if (error) {
                  lastError = error;
                }
              });
            })()
          : Promise.resolve();

      await Promise.all([rasterTask, rawTask]);
      const totalMs = Math.round(performance.now() - tStart);

      if (importedCount > 0) {
        flashNotice(`Imported ${importedCount} photo(s) in ${totalMs}ms (${Math.min(cores, valid.length)} threads)`);
      } else {
        flashNotice(lastError || 'Could not decode selected file in browser.');
      }
    },
    [flashNotice]
  );

  // ---------- Masks ----------
  const handleAddMask = useCallback(
    async (target: MaskTargetId) => {
      if (!activePhoto) return;
      const layer = createMaskLayer(target);
      try {
        const imgData = await rasterizeImageData(activePhoto.src, 256);
        const res = generateMaskRaster(layer, imgData, activePhoto.cv);
        layer.rasterWidth = res.width;
        layer.rasterHeight = res.height;
        layer.raster = res.raster;
      } catch {
        // leave empty raster
      }
      const next: Adjustments = {
        ...cloneAdjustments(activePhoto.adjustments),
        masks: [...activePhoto.adjustments.masks, layer],
      };
      commitAdjustments(next);
      setActiveMaskId(layer.id);
      setShowMaskOverlay(true);
      if (target === 'manual_brush') setBrushMode(true);
      flashNotice(`Added mask: ${layer.name}`);
    },
    [activePhoto, commitAdjustments, flashNotice]
  );

  const handleBrushStroke = useCallback(
    async (points: Array<{ x: number; y: number }>, erase: boolean) => {
      if (!activePhoto || !activeMaskId) return;
      const mask = activePhoto.adjustments.masks.find((m) => m.id === activeMaskId);
      if (!mask || mask.target !== 'manual_brush') return;
      const updatedMask: MaskLayer = {
        ...mask,
        shape: {
          ...mask.shape,
          brushStrokes: [
            ...(mask.shape.brushStrokes || []),
            { points, radius: brushSize, flow: brushFlow, feather: brushFeather, erase },
          ],
        },
      };
      try {
        const imgData = await rasterizeImageData(activePhoto.src, 256);
        const res = generateMaskRaster(updatedMask, imgData, activePhoto.cv);
        updatedMask.rasterWidth = res.width;
        updatedMask.rasterHeight = res.height;
        updatedMask.raster = res.raster;
      } catch {
        // skip
      }
      const next: Adjustments = {
        ...activePhoto.adjustments,
        masks: activePhoto.adjustments.masks.map((m) => (m.id === activeMaskId ? updatedMask : m)),
      };
      commitAdjustments(next);
    },
    [activePhoto, activeMaskId, brushSize, brushFlow, brushFeather, commitAdjustments]
  );

  // ---------- Local LLM Editing Copilot ----------
  const handleCopilotSubmit = useCallback(
    async (prompt: string) => {
      if (!activePhoto) return;
      setCopilotBusy(true);
      try {
        const prop = await runEditingCopilot(activePhoto, prompt, llmConfig);
        setProposal(prop);
        setPreviewingBefore(false);
        // Live preview the proposed adjustments without committing undo step yet
      } finally {
        setCopilotBusy(false);
      }
    },
    [activePhoto, llmConfig]
  );

  const handleBatchDirector = useCallback(
    async (prompt: string) => {
      const ids = targetBatchIds();
      if (ids.length === 0) return;
      setCopilotBusy(true);
      flashNotice(`Batch Director analyzing ${ids.length} photo(s)...`);
      try {
        const updates = new Map<string, Adjustments>();
        for (const id of ids) {
          const photo = photos.find((p) => p.id === id);
          if (!photo) continue;
          const prop = await runEditingCopilot(photo, prompt, llmConfig);
          updates.set(id, prop.afterSnapshot);
        }
        setPhotos((prev) => {
          const next = prev.map((p) => {
            const adj = updates.get(p.id);
            return adj ? { ...p, adjustments: adj, isEdited: hasAnyEdits(adj) } : p;
          });
          savePhotosToCatalog(next);
          return next;
        });
        flashNotice(`Batch Director applied tailored edits to ${updates.size} photo(s)`);
      } finally {
        setCopilotBusy(false);
      }
    },
    [targetBatchIds, photos, llmConfig, flashNotice]
  );

  const handleApplyProposal = useCallback(() => {
    if (!proposal || !activePhoto) return;
    commitAdjustments(proposal.afterSnapshot);
    setProposal(null);
    setPreviewingBefore(false);
    flashNotice('Applied copilot edit (press Ctrl+Z to undo)');
  }, [proposal, activePhoto, commitAdjustments, flashNotice]);

  // ---------- Selective Copy / Paste ----------
  const handleConfirmCopy = useCallback(
    (sel: CopySelectionState) => {
      setCopySelection(sel);
      saveCopySelection(sel);
      if (activePhoto) {
        setCopiedSource({
          ...activePhoto,
          adjustments: cloneAdjustments(activePhoto.adjustments),
        });
        flashNotice(`Copied settings from ${activePhoto.filename}`);
      }
      setCopyModalOpen(false);
    },
    [activePhoto, flashNotice]
  );

  const handleBatchPaste = useCallback(() => {
    if (!copiedSource) return;
    const ids = view === 'develop' && activePhoto ? [activePhoto.id] : targetBatchIds();
    setPhotos((prev) => {
      const next = prev.map((p) => {
        if (!ids.includes(p.id)) return p;
        const merged = applySelectiveCopy(p.adjustments, copiedSource.adjustments, copySelection);
        return { ...p, adjustments: merged, isEdited: hasAnyEdits(merged) };
      });
      savePhotosToCatalog(next);
      return next;
    });
    flashNotice(`Pasted selected sections onto ${ids.length} photo(s)`);
  }, [copiedSource, view, activePhoto, targetBatchIds, copySelection, flashNotice]);

  // ---------- Flag & Rating ----------
  const setFlag = useCallback((id: string, flag: FlagStatus) => {
    setPhotos((prev) => {
      const next = prev.map((p) => (p.id === id ? { ...p, flag } : p));
      savePhotosToCatalog(next);
      return next;
    });
  }, []);

  const setRating = useCallback((id: string, rating: number) => {
    setPhotos((prev) => {
      const next = prev.map((p) => (p.id === id ? { ...p, rating } : p));
      savePhotosToCatalog(next);
      return next;
    });
  }, []);

  // ---------- Multi-Threaded Export ----------
  const handleStartExport = useCallback(
    async (settings: ExportSettings) => {
      const list =
        settings.scope === 'single'
          ? activePhoto
            ? [activePhoto]
            : []
          : settings.scope === 'selected'
            ? photos.filter((p) => selectedIds.has(p.id))
            : settings.scope === 'picked'
              ? photos.filter((p) => p.flag === 'pick')
              : photos;
      if (list.length === 0) return;

      const controller = new AbortController();
      exportAbortRef.current = controller;
      setExporting(true);
      setExportProgress({ completed: 0, total: list.length, currentFilename: list[0].filename, cancelled: false });

      try {
        const res = await runMultiThreadedExport(
          list,
          settings,
          customLuts,
          (prog) => setExportProgress(prog),
          controller.signal
        );
        if (res.exportedIds.length > 0) {
          const ts = Date.now();
          setPhotos((prev) => {
            const next = prev.map((p) =>
              res.exportedIds.includes(p.id) ? { ...p, exportedAt: ts } : p
            );
            savePhotosToCatalog(next);
            return next;
          });
        }
        flashNotice(
          res.cancelled
            ? `Export cancelled (${res.exportedIds.length} saved)`
            : `Exported ${res.exportedIds.length} photo(s) using ${settings.threads} CPU thread(s)`
        );
      } finally {
        setExporting(false);
        setExportOpen(false);
        exportAbortRef.current = null;
      }
    },
    [activePhoto, photos, selectedIds, customLuts, flashNotice]
  );

  // ---------- Lightroom-Style Keyboard Shortcuts ----------
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && activePhoto) {
        e.preventDefault();
        setCopyModalOpen(true);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' && copiedSource) {
        e.preventDefault();
        handleBatchPaste();
        return;
      }
      if (e.key === 'g' || e.key === 'G') {
        setView('library');
        return;
      }
      if (e.key === 'd' || e.key === 'D') {
        setView('develop');
        return;
      }
      if (e.key === '\\') {
        setShowBeforeHold(true);
        return;
      }
      if (!activePhoto) return;

      if (e.key === 'p' || e.key === 'P') {
        setFlag(activePhoto.id, 'pick');
      } else if (e.key === 'x' || e.key === 'X') {
        setFlag(activePhoto.id, 'reject');
      } else if (e.key === 'u' || e.key === 'U') {
        setFlag(activePhoto.id, 'none');
      } else if (['1', '2', '3', '4', '5'].includes(e.key)) {
        setRating(activePhoto.id, parseInt(e.key, 10));
      } else if (e.key === '0') {
        setRating(activePhoto.id, 0);
      } else if (e.key === 'ArrowRight') {
        const idx = filteredPhotos.findIndex((p) => p.id === activePhoto.id);
        if (idx >= 0 && idx < filteredPhotos.length - 1) setActiveId(filteredPhotos[idx + 1].id);
      } else if (e.key === 'ArrowLeft') {
        const idx = filteredPhotos.findIndex((p) => p.id === activePhoto.id);
        if (idx > 0) setActiveId(filteredPhotos[idx - 1].id);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === '\\') setShowBeforeHold(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [activePhoto, filteredPhotos, handleUndo, handleRedo, copiedSource, handleBatchPaste, setFlag, setRating]);

  // Displayed adjustments (supports live proposal preview before applying!)
  const displayedAdjustments = useMemo(() => {
    if (!activePhoto) return createDefaultAdjustments();
    if (proposal) return previewingBefore ? proposal.beforeSnapshot : proposal.afterSnapshot;
    return activePhoto.adjustments;
  }, [activePhoto, proposal, previewingBefore]);

  const activeLut = useMemo(() => {
    const id = displayedAdjustments.lutId;
    return id ? customLuts.find((l) => l.id === id) || null : null;
  }, [displayedAdjustments.lutId, customLuts]);

  const activeMaskObj = useMemo(() => {
    if (!activePhoto) return null;
    return displayedAdjustments.masks.find((m) => m.id === activeMaskId) || null;
  }, [activePhoto, displayedAdjustments.masks, activeMaskId]);

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0b0b0c] text-[#f4f4f6] overflow-hidden">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="h-12 shrink-0 bg-[#141416] border-b border-[#242429] px-5 flex items-center justify-between gap-8">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => setView('develop')}
          className="text-[15px] font-bold tracking-tight text-white whitespace-nowrap shrink-0"
        >
          Kuro Room
        </button>

        {/* Zone 2: Concise single-line nav links */}
        <nav className="flex items-center gap-6 text-[12.5px] font-medium">
          <button
            type="button"
            onClick={() => setView('library')}
            className={`whitespace-nowrap shrink-0 pb-0.5 border-b transition-colors ${
              view === 'library' ? 'text-white border-[#e85d2a]' : 'text-[#9d9da7] border-transparent hover:text-white'
            }`}
          >
            Library
          </button>
          <button
            type="button"
            onClick={() => setView('develop')}
            className={`whitespace-nowrap shrink-0 pb-0.5 border-b transition-colors ${
              view === 'develop' ? 'text-white border-[#e85d2a]' : 'text-[#9d9da7] border-transparent hover:text-white'
            }`}
          >
            Develop
          </button>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="text-[#9d9da7] hover:text-white whitespace-nowrap shrink-0 transition-colors"
          >
            Import
          </button>
          <button
            type="button"
            onClick={() => setLlmDrawerOpen(true)}
            className="text-[#9d9da7] hover:text-white whitespace-nowrap shrink-0 transition-colors"
          >
            Local LLM
          </button>
        </nav>

        {/* Zone 3: Single Primary Action */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            disabled={photos.length === 0}
            className="px-4 py-1.5 text-[12px] font-semibold bg-[#e85d2a] hover:bg-[#f26c3a] disabled:opacity-40 text-white rounded whitespace-nowrap shrink-0 transition-colors"
          >
            Export
          </button>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,.dng,.arw,.cr2,.cr3,.nef,.raf,.orf,.rw2"
          className="hidden"
          onChange={(e) => {
            if (e.target.files) handleImportFiles(e.target.files);
            e.target.value = '';
          }}
        />
      </header>

      {/* Main Workspace Area */}
      {view === 'library' ? (
        <LibraryGrid
          photos={filteredPhotos}
          allCount={photos.length}
          activeId={activeId}
          selectedIds={selectedIds}
          filter={filter}
          minStars={minStars}
          copiedSource={copiedSource}
          copySelection={copySelection}
          burstGroups={burstGroups}
          batchNotice={notice}
          onSelectFilter={setFilter}
          onSelectMinStars={setMinStars}
          onToggleSelect={(id, multi) => {
            setActiveId(id);
            setSelectedIds((prev) => {
              const next = new Set(multi ? prev : []);
              if (next.has(id) && multi) next.delete(id);
              else next.add(id);
              return next;
            });
          }}
          onOpenDevelop={(id) => {
            setActiveId(id);
            setView('develop');
          }}
          onSetFlag={setFlag}
          onSetRating={setRating}
          onImportFiles={handleImportFiles}
          onAutoAll={() => runBatchAutoTone(photos.map((p) => p.id))}
          onAutoWBAll={() => runBatchAutoWB(photos.map((p) => p.id))}
          onBatchAutoSelected={() => runBatchAutoTone(targetBatchIds())}
          onBatchAutoWBSelected={() => runBatchAutoWB(targetBatchIds())}
          onBatchAICull={() => void handleBatchAICull()}
          onOpenCullCriteria={() => setCullCriteriaOpen(true)}
          onSelectBestFromBursts={handleSelectBestFromBursts}
          onBatchReset={() => {
            const ids = targetBatchIds();
            setPhotos((prev) => {
              const next = prev.map((p) =>
                ids.includes(p.id) ? { ...p, adjustments: createDefaultAdjustments(), isEdited: false } : p
              );
              savePhotosToCatalog(next);
              return next;
            });
            flashNotice(`Reset ${ids.length} photo(s)`);
          }}
          onBatchRemove={() => {
            const rm = selectedIds;
            setPhotos((prev) => {
              const next = prev.filter((p) => !rm.has(p.id));
              savePhotosToCatalog(next);
              setActiveId(next[0]?.id || null);
              return next;
            });
            setSelectedIds(new Set());
            flashNotice(`Removed ${rm.size} photo(s)`);
          }}
          onClearAll={() => {
            setPhotos([]);
            setActiveId(null);
            setSelectedIds(new Set());
            clearCatalogDB();
            flashNotice('Catalog cleared');
          }}
          onStampProfile={(profileId: FilmProfileId) => {
            const ids = targetBatchIds();
            setPhotos((prev) => {
              const next = prev.map((p) => {
                if (!ids.includes(p.id)) return p;
                const adj = { ...cloneAdjustments(p.adjustments), profileId, profileStrength: 100 };
                return { ...p, adjustments: adj, isEdited: true };
              });
              savePhotosToCatalog(next);
              return next;
            });
            flashNotice(`Stamped ${profileId} onto ${ids.length} photo(s)`);
          }}
          onOpenCopyModal={() => {
            if (activePhoto) setCopyModalOpen(true);
          }}
          onBatchPaste={handleBatchPaste}
        />
      ) : (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          {/* Left-Center: Toolbar + Canvas + Copilot + Filmstrip */}
          <div className="flex-1 flex flex-col min-w-0 min-h-0 overflow-hidden">
            {/* Develop Action Strip */}
            {activePhoto && (
              <div className="h-9 shrink-0 bg-[#111113] border-b border-[#222227] px-3 flex items-center justify-between gap-4 text-[11px]">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFlag(activePhoto.id, activePhoto.flag === 'pick' ? 'none' : 'pick')}
                    className={`px-2 py-0.5 rounded flex items-center gap-1 transition-colors whitespace-nowrap ${
                      activePhoto.flag === 'pick' ? 'bg-[#22c55e] text-[#051a0d] font-medium' : 'text-[#a1a1aa] hover:text-white'
                    }`}
                    title="Pick (P)"
                  >
                    <Check className="w-3 h-3" />
                    <span>Pick</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setFlag(activePhoto.id, activePhoto.flag === 'reject' ? 'none' : 'reject')}
                    className={`px-2 py-0.5 rounded flex items-center gap-1 transition-colors whitespace-nowrap ${
                      activePhoto.flag === 'reject' ? 'bg-[#ef4444] text-white font-medium' : 'text-[#a1a1aa] hover:text-white'
                    }`}
                    title="Reject (X)"
                  >
                    <X className="w-3 h-3" />
                    <span>Reject</span>
                  </button>
                  <div className="hidden sm:flex items-center gap-0.5 pl-1">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setRating(activePhoto.id, activePhoto.rating === s ? 0 : s)}
                        className="p-0.5"
                      >
                        <Star
                          className={`w-3 h-3 ${
                            s <= activePhoto.rating ? 'fill-[#f4f4f6] text-[#f4f4f6]' : 'text-[#484852] hover:text-[#a1a1aa]'
                          }`}
                        />
                      </button>
                    ))}
                  </div>
                  {notice && (
                    <>
                      <span className="h-3.5 w-px bg-[#26262b] mx-1" />
                      <span className="text-[#e85d2a] font-medium truncate max-w-[280px]">{notice}</span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={handleUndo}
                    disabled={undoStack.length === 0}
                    className="p-1 rounded text-[#a1a1aa] hover:text-white disabled:opacity-30"
                    title="Undo (Ctrl+Z)"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleRedo}
                    disabled={redoStack.length === 0}
                    className="p-1 rounded text-[#a1a1aa] hover:text-white disabled:opacity-30"
                    title="Redo (Ctrl+Shift+Z)"
                  >
                    <Redo2 className="w-3.5 h-3.5" />
                  </button>
                  <span className="h-3.5 w-px bg-[#26262b] mx-1" />
                  <button
                    type="button"
                    onClick={() => setCopyModalOpen(true)}
                    className="px-2 py-0.5 rounded text-[#a1a1aa] hover:text-white flex items-center gap-1 whitespace-nowrap"
                    title="Selective Copy (Ctrl+C)"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Copy</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleBatchPaste}
                    disabled={!copiedSource}
                    className="px-2 py-0.5 rounded text-[#a1a1aa] hover:text-white disabled:opacity-35 flex items-center gap-1 whitespace-nowrap"
                    title="Paste copied sections (Ctrl+V)"
                  >
                    <ClipboardPaste className="w-3 h-3" />
                    <span>Paste</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setCullCriteriaOpen(true)}
                    className="px-2 py-0.5 rounded text-[#a1a1aa] hover:text-white flex items-center gap-1 whitespace-nowrap"
                    title="View & edit AI culling criteria"
                  >
                    <SlidersHorizontal className="w-3 h-3" />
                    <span className="hidden md:inline">Criteria</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspectorOpen((o) => !o)}
                    className="p-1 rounded text-[#a1a1aa] hover:text-white ml-1"
                    title={inspectorOpen ? 'Hide inspector' : 'Show inspector'}
                  >
                    {inspectorOpen ? <PanelRightClose className="w-3.5 h-3.5" /> : <PanelRightOpen className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            )}

            {activePhoto ? (
              <CanvasViewer
                photo={activePhoto}
                adjustments={displayedAdjustments}
                lut={activeLut}
                showClipHigh={showClipHigh}
                showClipLow={showClipLow}
                eyedropperActive={eyedropperActive}
                onEyedropperPick={(w, t) => {
                  const next = {
                    ...cloneAdjustments(activePhoto.adjustments),
                    warmth: w,
                    tint: t,
                    temperature: warmthToKelvin(w),
                  };
                  commitAdjustments(next);
                  setEyedropperActive(false);
                  flashNotice(`WB sampled: ${warmthToKelvin(w)}K · ${t >= 0 ? '+' : ''}${t}`);
                }}
                onCancelEyedropper={() => setEyedropperActive(false)}
                activeMask={activeMaskObj}
                showMaskOverlay={showMaskOverlay}
                brushMode={brushMode}
                brushSize={brushSize}
                brushFeather={brushFeather}
                brushFlow={brushFlow}
                brushErase={brushErase}
                onBrushStroke={handleBrushStroke}
                onHistogramUpdate={setLiveHistogram}
                showBeforeHold={showBeforeHold}
                onToggleBeforeHold={setShowBeforeHold}
              />
            ) : (
              <div className="flex-1 flex items-center justify-center text-sm text-[#8e8e98]">
                Import photos to open the darkroom.
              </div>
            )}

            <CopilotBar
              llmConfig={llmConfig}
              llmStatus={llmStatus}
              busy={copilotBusy}
              proposal={proposal}
              previewingBefore={previewingBefore}
              onSubmitPrompt={handleCopilotSubmit}
              onBatchDirector={handleBatchDirector}
              onApplyProposal={handleApplyProposal}
              onDismissProposal={() => {
                setProposal(null);
                setPreviewingBefore(false);
              }}
              onTogglePreviewBefore={setPreviewingBefore}
              onOpenLLMSettings={() => setLlmDrawerOpen(true)}
            />

            <Filmstrip photos={filteredPhotos} activeId={activeId} onSelect={setActiveId} />
          </div>

          {/* Right-hand Collapsible Inspector */}
          {inspectorOpen && activePhoto && (
            <InspectorPanel
              photo={activePhoto}
              adjustments={displayedAdjustments}
              histogram={liveHistogram}
              customLuts={customLuts}
              userPresets={userPresets}
              maskPresets={maskPresets}
              gradingPresets={gradingPresets}
              showClipHigh={showClipHigh}
              showClipLow={showClipLow}
              eyedropperActive={eyedropperActive}
              activeMaskId={activeMaskId}
              showMaskOverlay={showMaskOverlay}
              brushMode={brushMode}
              brushSize={brushSize}
              brushFeather={brushFeather}
              brushFlow={brushFlow}
              brushErase={brushErase}
              onToggleClipHigh={() => setShowClipHigh((v) => !v)}
              onToggleClipLow={() => setShowClipLow((v) => !v)}
              onToggleEyedropper={() => setEyedropperActive((v) => !v)}
              onChange={applyLiveAdjustments}
              onCommit={commitAdjustments}
              onAutoTone={handleAutoTone}
              onAutoWB={handleAutoWB}
              onResetAll={handleResetActive}
              onUploadLut={async (file) => {
                try {
                  const text = await file.text();
                  const lut = parseCubeLut(text, file.name);
                  setCustomLuts((prev) => [...prev, lut]);
                  const next = { ...activePhoto.adjustments, lutId: lut.id, lutStrength: 100 };
                  commitAdjustments(next);
                  flashNotice(`Loaded LUT: ${lut.name}`);
                } catch (err) {
                  flashNotice(err instanceof Error ? err.message : 'Invalid .cube file');
                }
              }}
              onAddMask={handleAddMask}
              onSelectMask={setActiveMaskId}
              onDeleteMask={(id) => {
                const next = {
                  ...activePhoto.adjustments,
                  masks: activePhoto.adjustments.masks.filter((m) => m.id !== id),
                };
                commitAdjustments(next);
                setActiveMaskId(next.masks[0]?.id || null);
              }}
              onUpdateMask={(id, fn) => {
                const next = {
                  ...activePhoto.adjustments,
                  masks: activePhoto.adjustments.masks.map((m) => (m.id === id ? fn(m) : m)),
                };
                applyLiveAdjustments(next);
              }}
              onToggleMaskOverlay={() => setShowMaskOverlay((v) => !v)}
              onBrushSettings={(patch) => {
                if (patch.mode !== undefined) setBrushMode(patch.mode);
                if (patch.size !== undefined) setBrushSize(patch.size);
                if (patch.feather !== undefined) setBrushFeather(patch.feather);
                if (patch.flow !== undefined) setBrushFlow(patch.flow);
                if (patch.erase !== undefined) setBrushErase(patch.erase);
              }}
              onSaveUserPreset={(name) => {
                const p: UserPreset = {
                  id: `preset_${Date.now()}`,
                  name,
                  category: 'User',
                  adjustments: cloneAdjustments(activePhoto.adjustments),
                  createdAt: Date.now(),
                };
                const next = [p, ...userPresets];
                setUserPresets(next);
                saveUserPresets(next);
                flashNotice(`Saved preset: ${name}`);
              }}
              onApplyUserPreset={(preset) => {
                const next: Adjustments = {
                  ...cloneAdjustments(activePhoto.adjustments),
                  ...(preset.adjustments as Partial<Adjustments>),
                  masks: activePhoto.adjustments.masks,
                };
                commitAdjustments(next);
                flashNotice(`Applied preset: ${preset.name}`);
              }}
              onDeleteUserPreset={(id) => {
                const next = userPresets.filter((p) => p.id !== id);
                setUserPresets(next);
                saveUserPresets(next);
              }}
              onExportPresetsBundle={() => {
                const blob = new Blob(
                  [JSON.stringify({ userPresets, maskPresets, gradingPresets }, null, 2)],
                  { type: 'application/json' }
                );
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = 'kuro-room-presets.json';
                a.click();
                setTimeout(() => URL.revokeObjectURL(url), 1000);
              }}
              onImportPresetsBundle={async (file) => {
                try {
                  const data = JSON.parse(await file.text()) as {
                    userPresets?: UserPreset[];
                    maskPresets?: MaskPreset[];
                    gradingPresets?: GradingPreset[];
                  };
                  if (Array.isArray(data.userPresets)) {
                    setUserPresets(data.userPresets);
                    saveUserPresets(data.userPresets);
                  }
                  if (Array.isArray(data.maskPresets)) {
                    setMaskPresets(data.maskPresets);
                    saveMaskPresets(data.maskPresets);
                  }
                  if (Array.isArray(data.gradingPresets)) {
                    setGradingPresets(data.gradingPresets);
                    saveGradingPresets(data.gradingPresets);
                  }
                  flashNotice('Imported preset bundle');
                } catch {
                  flashNotice('Invalid preset JSON bundle');
                }
              }}
              onApplyMaskPreset={(maskId, preset) => {
                const next = {
                  ...activePhoto.adjustments,
                  masks: activePhoto.adjustments.masks.map((m) =>
                    m.id === maskId ? { ...m, adjustments: { ...preset.adjustments } } : m
                  ),
                };
                commitAdjustments(next);
              }}
              onSaveMaskPreset={(name, mask) => {
                const next = [{ id: `mp_${Date.now()}`, name, adjustments: { ...mask.adjustments } }, ...maskPresets];
                setMaskPresets(next);
                saveMaskPresets(next);
                flashNotice(`Saved mask preset: ${name}`);
              }}
              onSaveGradingPreset={(name) => {
                const next = [
                  {
                    id: `gp_${Date.now()}`,
                    name,
                    grading: {
                      shadows: { ...activePhoto.adjustments.grading.shadows },
                      midtones: { ...activePhoto.adjustments.grading.midtones },
                      highlights: { ...activePhoto.adjustments.grading.highlights },
                      balance: activePhoto.adjustments.grading.balance,
                    },
                  },
                  ...gradingPresets,
                ];
                setGradingPresets(next);
                saveGradingPresets(next);
                flashNotice(`Saved grading look: ${name}`);
              }}
              onApplyGradingPreset={(preset) => {
                const next = {
                  ...cloneAdjustments(activePhoto.adjustments),
                  grading: {
                    shadows: { ...preset.grading.shadows },
                    midtones: { ...preset.grading.midtones },
                    highlights: { ...preset.grading.highlights },
                    balance: preset.grading.balance,
                  },
                };
                commitAdjustments(next);
              }}
              allPhotos={photos}
              cullCriteria={cullCriteria}
              onOpenCullCriteria={() => setCullCriteriaOpen(true)}
            />
          )}
        </div>
      )}

      {/* Modals & Drawers */}
      <LLMSettingsDrawer
        open={llmDrawerOpen}
        config={llmConfig}
        status={llmStatus}
        onClose={() => setLlmDrawerOpen(false)}
        onSave={(cfg, st) => {
          setLlmConfig(cfg);
          setLlmStatus(st);
          saveLLMConfig(cfg);
          flashNotice(`Saved ${cfg.provider} endpoint (${st})`);
        }}
      />

      <CullCriteriaModal
        open={cullCriteriaOpen}
        criteria={cullCriteria}
        onClose={() => setCullCriteriaOpen(false)}
        onSave={(next, rerun) => {
          setCullCriteria(next);
          saveCullCriteria(next);
          if (rerun) {
            void handleBatchAICull(next);
          } else {
            flashNotice('Saved AI culling criteria');
          }
        }}
      />

      {activePhoto && (
        <SelectiveCopyModal
          open={copyModalOpen}
          selection={copySelection}
          sourceFilename={activePhoto.filename}
          onClose={() => setCopyModalOpen(false)}
          onConfirmCopy={handleConfirmCopy}
        />
      )}

      <ExportModal
        open={exportOpen}
        counts={{
          single: activePhoto ? 1 : 0,
          selected: selectedIds.size,
          picked: photos.filter((p) => p.flag === 'pick').length,
          all: photos.length,
        }}
        exporting={exporting}
        progress={exportProgress}
        onClose={() => setExportOpen(false)}
        onStartExport={handleStartExport}
        onCancelExport={() => exportAbortRef.current?.abort()}
      />
    </div>
  );
}
