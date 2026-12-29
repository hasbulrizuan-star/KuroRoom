import { Adjustments, CustomLut } from './types';
import { renderPixelsCPU } from './cpuRenderer';

export interface ExportWorkerRequest {
  id: string;
  buffer: ArrayBuffer;
  width: number;
  height: number;
  adjustments: Adjustments;
  lut: CustomLut | null;
}

export interface ExportWorkerResponse {
  id: string;
  buffer: ArrayBuffer;
  width: number;
  height: number;
  elapsedMs: number;
}

self.onmessage = (event: MessageEvent<ExportWorkerRequest>) => {
  const t0 = performance.now();
  const { id, buffer, width, height, adjustments, lut } = event.data;
  const src = new Uint8ClampedArray(buffer);
  const dst = new Uint8ClampedArray(src.length);
  renderPixelsCPU(src, dst, width, height, adjustments, lut);
  const elapsedMs = Math.round(performance.now() - t0);
  const outBuf = dst.buffer;
  (self as unknown as Worker).postMessage(
    { id, buffer: outBuf, width, height, elapsedMs } satisfies ExportWorkerResponse,
    [outBuf]
  );
};
