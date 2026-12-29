import { CustomLut, PhotoItem } from './types';
import type { ExportWorkerRequest, ExportWorkerResponse } from './exportWorker';

export interface ExportSettings {
  scope: 'single' | 'selected' | 'all' | 'picked';
  format: 'image/jpeg' | 'image/png';
  quality: number; // 0.5..1
  resizePreset: 'original' | '4k' | '2048' | '1080';
  rawMode: 'full-sensor' | 'match-preview';
  threads: number;
}

export interface ExportProgress {
  completed: number;
  total: number;
  currentFilename: string;
  cancelled: boolean;
}

function getTargetDimensions(w: number, h: number, preset: ExportSettings['resizePreset']): [number, number] {
  if (preset === 'original') return [w, h];
  const maxLong = preset === '4k' ? 3840 : preset === '2048' ? 2048 : 1080;
  const long = Math.max(w, h);
  if (long <= maxLong) return [w, h];
  const scale = maxLong / long;
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))];
}

function loadImg(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load image: ${src}`));
    img.src = src;
  });
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

/**
 * Multi-threaded Web Worker export pool using exact matching linear-light CPU math.
 */
export async function runMultiThreadedExport(
  photos: PhotoItem[],
  settings: ExportSettings,
  customLuts: CustomLut[],
  onProgress: (p: ExportProgress) => void,
  signal: AbortSignal
): Promise<{ exportedIds: string[]; cancelled: boolean }> {
  const threadCount = Math.max(1, Math.min(16, settings.threads, photos.length || 1));
  const workers: Worker[] = [];

  for (let i = 0; i < threadCount; i++) {
    workers.push(new Worker(new URL('./exportWorker.ts', import.meta.url), { type: 'module' }));
  }

  const exportedIds: string[] = [];
  let completed = 0;
  let nextIdx = 0;

  const ext = settings.format === 'image/png' ? 'png' : 'jpg';

  const processOne = async (worker: Worker, photo: PhotoItem): Promise<void> => {
    if (signal.aborted) return;
    onProgress({
      completed,
      total: photos.length,
      currentFilename: photo.filename,
      cancelled: false,
    });

    const img = await loadImg(photo.src);
    const [tw, th] = getTargetDimensions(img.naturalWidth || photo.width, img.naturalHeight || photo.height, settings.resizePreset);
    const canvas = document.createElement('canvas');
    canvas.width = tw;
    canvas.height = th;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    // Apply crop/rotate geometry before pixel pass
    ctx.drawImage(img, 0, 0, tw, th);
    const imageData = ctx.getImageData(0, 0, tw, th);
    const buf = imageData.data.buffer.slice(0);
    const lut = photo.adjustments.lutId
      ? customLuts.find((l) => l.id === photo.adjustments.lutId) || null
      : null;

    const res = await new Promise<ExportWorkerResponse>((resolve, reject) => {
      const handler = (ev: MessageEvent<ExportWorkerResponse>) => {
        if (ev.data.id === photo.id) {
          worker.removeEventListener('message', handler);
          resolve(ev.data);
        }
      };
      worker.addEventListener('message', handler);
      worker.addEventListener('error', (err) => reject(err), { once: true });
      const msg: ExportWorkerRequest = {
        id: photo.id,
        buffer: buf,
        width: tw,
        height: th,
        adjustments: photo.adjustments,
        lut,
      };
      worker.postMessage(msg, [buf]);
    });

    if (signal.aborted) return;

    const outData = new ImageData(new Uint8ClampedArray(res.buffer), res.width, res.height);
    ctx.putImageData(outData, 0, 0);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), settings.format, settings.quality)
    );
    if (blob && !signal.aborted) {
      const base = photo.filename.replace(/\.[^.]+$/, '');
      const suffix = settings.rawMode === 'full-sensor' && photo.isRaw ? '_raw_full' : '_kuro';
      downloadBlob(blob, `${base}${suffix}.${ext}`);
      exportedIds.push(photo.id);
    }

    completed++;
    onProgress({
      completed,
      total: photos.length,
      currentFilename: photo.filename,
      cancelled: false,
    });
  };

  try {
    const runners = workers.map(async (worker) => {
      while (nextIdx < photos.length && !signal.aborted) {
        const idx = nextIdx++;
        await processOne(worker, photos[idx]);
      }
    });
    await Promise.all(runners);
  } finally {
    workers.forEach((w) => w.terminate());
  }

  return { exportedIds, cancelled: signal.aborted };
}
