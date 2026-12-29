import { ExifData } from './types';
import type { RawWorkerRequest, RawWorkerResponse } from './rawDecoderWorker';

export interface DecodedRawResult {
  objectUrl: string;
  width: number;
  height: number;
  format: string;
  orientation: number;
  rotate90: 0 | 1 | 2 | 3;
  exif: Partial<ExifData>;
  mode: 'raf-jpeg' | 'tiff-ifd-jpeg' | 'dng-rgb-strip' | 'scanned-jpeg' | 'direct';
  elapsedMs: number;
}

/**
 * Dispatches RAW decoding across a parallel Web Worker pool using all available CPU cores
 * (navigator.hardwareConcurrency). Each worker uses zero-copy File.slice header jumps
 * and SIMD-accelerated indexOf(0xFF) preview extraction so the UI never freezes.
 */
export async function decodeRawBatchParallel(
  files: File[],
  onItemDecoded?: (file: File, result: DecodedRawResult | null, error?: string) => void
): Promise<Array<{ file: File; result: DecodedRawResult | null; error?: string }>> {
  if (files.length === 0) return [];
  const cores = Math.max(1, Math.min(16, navigator.hardwareConcurrency || 4));
  const workerCount = Math.min(cores, files.length);
  const workers: Worker[] = [];

  for (let i = 0; i < workerCount; i++) {
    workers.push(new Worker(new URL('./rawDecoderWorker.ts', import.meta.url), { type: 'module' }));
  }

  const results: Array<{ file: File; result: DecodedRawResult | null; error?: string }> = new Array(
    files.length
  );
  let nextIdx = 0;

  const runWorker = async (worker: Worker) => {
    while (nextIdx < files.length) {
      const idx = nextIdx++;
      const file = files[idx];
      const id = `raw_${idx}_${Date.now()}`;

      const res = await new Promise<RawWorkerResponse>((resolve) => {
        const handler = (ev: MessageEvent<RawWorkerResponse>) => {
          if (ev.data.id === id) {
            worker.removeEventListener('message', handler);
            resolve(ev.data);
          }
        };
        worker.addEventListener('message', handler);
        worker.addEventListener(
          'error',
          (err) => {
            worker.removeEventListener('message', handler);
            resolve({
              id,
              ok: false,
              error: err.message || `Worker decode error on ${file.name}`,
              elapsedMs: 0,
            });
          },
          { once: true }
        );
        const msg: RawWorkerRequest = { id, file };
        worker.postMessage(msg);
      });

      if (res.ok && res.jpegBuffer && res.width && res.height) {
        const blob = new Blob([res.jpegBuffer], { type: 'image/jpeg' });
        const objectUrl = URL.createObjectURL(blob);
        const decoded: DecodedRawResult = {
          objectUrl,
          width: res.width,
          height: res.height,
          format: res.format || 'RAW',
          orientation: res.orientation || 1,
          rotate90: res.rotate90 || 0,
          exif: res.exif || {},
          mode: res.mode || 'scanned-jpeg',
          elapsedMs: res.elapsedMs,
        };
        results[idx] = { file, result: decoded };
        onItemDecoded?.(file, decoded);
      } else {
        results[idx] = { file, result: null, error: res.error };
        onItemDecoded?.(file, null, res.error);
      }
    }
  };

  try {
    await Promise.all(workers.map((w) => runWorker(w)));
  } finally {
    workers.forEach((w) => w.terminate());
  }

  return results;
}

/**
 * Single-file convenience wrapper using the fast header-jump worker.
 */
export async function decodeRawFileInBrowser(file: File): Promise<DecodedRawResult> {
  const [item] = await decodeRawBatchParallel([file]);
  if (item?.result) return item.result;
  throw new Error(item?.error || `Could not decode ${file.name}`);
}
