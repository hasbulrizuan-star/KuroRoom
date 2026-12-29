import React, { useEffect, useRef, useState } from 'react';
import {
  Columns2,
  Eye,
  Pipette,
  Maximize2,
  ZoomIn,
  ZoomOut,
  RotateCcw,
} from 'lucide-react';
import { Adjustments, CustomLut, MaskLayer, PhotoItem } from '../engine/types';
import { WebGLDarkroomRenderer } from '../engine/webglRenderer';
import { computeCanvasHistogram, renderPixelsCPU } from '../engine/cpuRenderer';
import { clamp, srgbToLinear } from '../engine/toneMath';

interface CanvasViewerProps {
  photo: PhotoItem;
  adjustments: Adjustments;
  lut: CustomLut | null;
  showClipHigh: boolean;
  showClipLow: boolean;
  eyedropperActive: boolean;
  onEyedropperPick: (warmth: number, tint: number) => void;
  onCancelEyedropper: () => void;
  activeMask: MaskLayer | null;
  showMaskOverlay: boolean;
  brushMode: boolean;
  brushSize: number;
  brushFeather: number;
  brushFlow: number;
  brushErase: boolean;
  onBrushStroke: (points: Array<{ x: number; y: number }>, erase: boolean) => void;
  onHistogramUpdate: (h: { r: Uint32Array; g: Uint32Array; b: Uint32Array; luma: Uint32Array }) => void;
  showBeforeHold: boolean;
  onToggleBeforeHold: (v: boolean) => void;
  onZoomLabelChange?: (label: string) => void;
}

export const CanvasViewer: React.FC<CanvasViewerProps> = ({
  photo,
  adjustments,
  lut,
  showClipHigh,
  showClipLow,
  eyedropperActive,
  onEyedropperPick,
  onCancelEyedropper,
  activeMask,
  showMaskOverlay,
  brushMode,
  brushSize,
  brushFeather,
  brushFlow,
  brushErase,
  onBrushStroke,
  onHistogramUpdate,
  showBeforeHold,
  onToggleBeforeHold,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<WebGLDarkroomRenderer | null>(null);
  const sourceImgRef = useRef<HTMLImageElement | null>(null);
  const usingCPUFallback = useRef(false);

  const [imgSize, setImgSize] = useState<{ w: number; h: number }>({ w: photo.width, h: photo.height });
  const [splitEnabled, setSplitEnabled] = useState(false);
  const [splitPos, setSplitPos] = useState(0.5);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [imgError, setImgError] = useState(false);

  const dragState = useRef<{
    kind: 'none' | 'pan' | 'split' | 'brush';
    startX: number;
    startY: number;
    origPanX: number;
    origPanY: number;
    points: Array<{ x: number; y: number }>;
  }>({ kind: 'none', startX: 0, startY: 0, origPanX: 0, origPanY: 0, points: [] });

  const histTimer = useRef<number | null>(null);

  // Initialize WebGL2 renderer once
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    try {
      const r = new WebGLDarkroomRenderer(canvas);
      rendererRef.current = r;
      usingCPUFallback.current = false;
    } catch {
      usingCPUFallback.current = true;
    }
    return () => {
      rendererRef.current?.dispose();
      rendererRef.current = null;
    };
  }, []);

  // Load source image when photo.src changes
  useEffect(() => {
    let active = true;
    setImgError(false);
    setZoom(1);
    setPan({ x: 0, y: 0 });
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!active) return;
      sourceImgRef.current = img;
      const w = img.naturalWidth || 1200;
      const h = img.naturalHeight || 900;
      setImgSize({ w, h });
      const canvas = canvasRef.current;
      if (canvas) {
        const maxSide = 1440;
        const scale = Math.min(1, maxSide / Math.max(w, h));
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
      }
      rendererRef.current?.setImage(img);
      triggerRender();
    };
    img.onerror = () => {
      if (!active) return;
      setImgError(true);
    };
    img.src = photo.src;
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photo.src]);

  const triggerRender = () => {
    const canvas = canvasRef.current;
    const img = sourceImgRef.current;
    if (!canvas || !img) return;

    if (rendererRef.current && !usingCPUFallback.current) {
      rendererRef.current.render(adjustments, {
        lut,
        showOriginal: showBeforeHold,
        splitPos: splitEnabled ? splitPos : -1,
        showClipHigh,
        showClipLow,
        activeMask,
        showMaskOverlay,
      });
    } else {
      // Exact CPU fallback renderer
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        if (!showBeforeHold) {
          const id = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const dst = new Uint8ClampedArray(id.data.length);
          renderPixelsCPU(id.data, dst, canvas.width, canvas.height, adjustments, lut);
          ctx.putImageData(new ImageData(dst, canvas.width, canvas.height), 0, 0);
        }
      }
    }

    if (histTimer.current) window.clearTimeout(histTimer.current);
    histTimer.current = window.setTimeout(() => {
      if (canvasRef.current) {
        onHistogramUpdate(computeCanvasHistogram(canvasRef.current));
      }
    }, 90);
  };

  useEffect(() => {
    triggerRender();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    adjustments,
    lut,
    showClipHigh,
    showClipLow,
    showBeforeHold,
    splitEnabled,
    splitPos,
    showMaskOverlay,
    activeMask?.id,
    activeMask?.invert,
    activeMask?.raster,
    imgSize.w,
  ]);

  const canvasCoordsFromEvent = (e: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const rect = canvasRef.current!.getBoundingClientRect();
    return {
      x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((e.clientY - rect.top) / rect.height, 0, 1),
    };
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!canvasRef.current) return;
    const pt = canvasCoordsFromEvent(e);

    if (eyedropperActive && sourceImgRef.current) {
      // Sample raw source image pixel for neutral WB calculation
      const tmp = document.createElement('canvas');
      tmp.width = 256;
      tmp.height = 192;
      const ctx = tmp.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.drawImage(sourceImgRef.current, 0, 0, tmp.width, tmp.height);
        const px = Math.min(tmp.width - 1, Math.floor(pt.x * tmp.width));
        const py = Math.min(tmp.height - 1, Math.floor(pt.y * tmp.height));
        const d = ctx.getImageData(px, py, 1, 1).data;
        const lr = Math.max(0.01, srgbToLinear(d[0] / 255));
        const lg = Math.max(0.01, srgbToLinear(d[1] / 255));
        const lb = Math.max(0.01, srgbToLinear(d[2] / 255));
        const wShift = Math.round(clamp(Math.log(lb / lr) * 52, -70, 70));
        const tShift = Math.round(clamp(Math.log(lg / ((lr + lb) * 0.5)) * 58, -50, 50));
        onEyedropperPick(wShift, tShift);
      } else {
        onCancelEyedropper();
      }
      return;
    }

    if (brushMode && activeMask?.target === 'manual_brush') {
      dragState.current = {
        kind: 'brush',
        startX: e.clientX,
        startY: e.clientY,
        origPanX: pan.x,
        origPanY: pan.y,
        points: [pt],
      };
      (e.target as Element).setPointerCapture(e.pointerId);
      return;
    }

    if (splitEnabled && Math.abs(pt.x - splitPos) < 0.04) {
      dragState.current = {
        kind: 'split',
        startX: e.clientX,
        startY: e.clientY,
        origPanX: pan.x,
        origPanY: pan.y,
        points: [],
      };
      (e.target as Element).setPointerCapture(e.pointerId);
      return;
    }

    if (zoom > 1.02) {
      dragState.current = {
        kind: 'pan',
        startX: e.clientX,
        startY: e.clientY,
        origPanX: pan.x,
        origPanY: pan.y,
        points: [],
      };
      (e.target as Element).setPointerCapture(e.pointerId);
    }
  };

  const handleCanvasPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const st = dragState.current;
    if (st.kind === 'none') return;
    if (st.kind === 'split') {
      const pt = canvasCoordsFromEvent(e);
      setSplitPos(clamp(pt.x, 0.04, 0.96));
    } else if (st.kind === 'pan') {
      setPan({
        x: st.origPanX + (e.clientX - st.startX),
        y: st.origPanY + (e.clientY - st.startY),
      });
    } else if (st.kind === 'brush') {
      const pt = canvasCoordsFromEvent(e);
      st.points.push(pt);
    }
  };

  const handleCanvasPointerUp = () => {
    const st = dragState.current;
    if (st.kind === 'brush' && st.points.length > 0) {
      onBrushStroke(st.points, brushErase);
    }
    dragState.current = { kind: 'none', startX: 0, startY: 0, origPanX: 0, origPanY: 0, points: [] };
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey && zoom === 1) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.15 : 0.87;
    const next = clamp(zoom * factor, 1, 4);
    setZoom(next);
    if (next <= 1.02) setPan({ x: 0, y: 0 });
  };

  return (
    <div
      ref={containerRef}
      className="relative flex-1 flex flex-col min-w-0 min-h-0 bg-[#0b0b0c] overflow-hidden select-none"
      onWheel={handleWheel}
    >
      {/* Main Canvas Stage */}
      <div className="flex-1 flex items-center justify-center p-4 min-h-0 overflow-hidden relative">
        {imgError ? (
          <div className="flex flex-col items-center justify-center gap-2 text-[#8e8e98] bg-[#141416] border border-[#242429] rounded px-8 py-12">
            <span className="text-sm font-medium text-[#e4e4e7]">{photo.filename}</span>
            <span className="text-xs">Unable to decode image preview.</span>
          </div>
        ) : (
          <div
            className="relative max-w-full max-h-full flex items-center justify-center"
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: 'center center',
              transition: dragState.current.kind === 'pan' ? 'none' : 'transform 140ms cubic-bezier(0.16,1,0.3,1)',
            }}
          >
            <canvas
              ref={canvasRef}
              onPointerDown={handleCanvasPointerDown}
              onPointerMove={handleCanvasPointerMove}
              onPointerUp={handleCanvasPointerUp}
              onPointerCancel={handleCanvasPointerUp}
              className={`max-w-full max-h-[calc(100vh-230px)] w-auto h-auto object-contain block shadow-2xl ${
                eyedropperActive
                  ? 'cursor-crosshair'
                  : brushMode
                    ? 'cursor-cell'
                    : zoom > 1.02
                      ? 'cursor-grab active:cursor-grabbing'
                      : 'cursor-default'
              }`}
            />
            {splitEnabled && (
              <>
                <div
                  className="pointer-events-none absolute top-2 left-2 px-1.5 py-0.5 text-[10px] font-medium text-white bg-black/65 rounded"
                >
                  Before
                </div>
                <div
                  className="pointer-events-none absolute top-2 right-2 px-1.5 py-0.5 text-[10px] font-medium text-white bg-black/65 rounded"
                >
                  After
                </div>
              </>
            )}
            {showBeforeHold && (
              <div className="pointer-events-none absolute top-2 left-2 px-2 py-0.5 text-[10.5px] font-medium text-white bg-[#e85d2a]/90 rounded">
                Original Preview
              </div>
            )}
          </div>
        )}
      </div>

      {/* Viewer Utility Bar */}
      <div className="h-9 shrink-0 bg-[#111113] border-t border-[#222227] px-3 flex items-center justify-between gap-4 text-[11px] text-[#a1a1aa]">
        <div className="flex items-center gap-3 min-w-0 truncate">
          <span className="text-[#f4f4f6] font-medium truncate">{photo.filename}</span>
          <span className="text-[#3f3f46]" aria-hidden="true">·</span>
          <span className="font-mono tabular-nums whitespace-nowrap shrink-0">
            {photo.exif.dimensions}
          </span>
          {photo.cv && (
            <>
              <span className="text-[#3f3f46]" aria-hidden="true">·</span>
              <span className="font-mono tabular-nums whitespace-nowrap shrink-0 hidden sm:inline">
                Sharp {photo.cv.sharpness}
              </span>
            </>
          )}
          {eyedropperActive && (
            <>
              <span className="text-[#3f3f46]" aria-hidden="true">·</span>
              <span className="text-[#e85d2a] font-medium whitespace-nowrap">Click a neutral surface for WB</span>
            </>
          )}
          {brushMode && (
            <>
              <span className="text-[#3f3f46]" aria-hidden="true">·</span>
              <span className="text-[#e85d2a] font-medium whitespace-nowrap">
                {brushErase ? 'Erase' : 'Paint'} brush · {Math.round(brushSize * 100)}px · Feather {Math.round(brushFeather * 100)}% · Flow {Math.round(brushFlow * 100)}%
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setSplitEnabled((s) => !s)}
            className={`flex items-center gap-1 px-2 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
              splitEnabled ? 'bg-[#2a2a30] text-white' : 'hover:bg-[#1e1e23] hover:text-white'
            }`}
            title="Split Before/After compare (S)"
          >
            <Columns2 className="w-3.5 h-3.5" />
            <span>Split</span>
          </button>
          <button
            type="button"
            onMouseDown={() => onToggleBeforeHold(true)}
            onMouseUp={() => onToggleBeforeHold(false)}
            onMouseLeave={() => onToggleBeforeHold(false)}
            className={`flex items-center gap-1 px-2 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
              showBeforeHold ? 'bg-[#e85d2a] text-white' : 'hover:bg-[#1e1e23] hover:text-white'
            }`}
            title="Hold to view Original (\\)"
          >
            <Eye className="w-3.5 h-3.5" />
            <span>Before</span>
          </button>
          <button
            type="button"
            onClick={() => (eyedropperActive ? onCancelEyedropper() : undefined)}
            className={`hidden md:flex items-center gap-1 px-1.5 py-1 rounded transition-colors whitespace-nowrap shrink-0 ${
              eyedropperActive ? 'bg-[#e85d2a] text-white' : 'text-[#6e6e78]'
            }`}
            title="White balance eyedropper"
            disabled={!eyedropperActive}
          >
            <Pipette className="w-3.5 h-3.5" />
          </button>
          <span className="h-3.5 w-px bg-[#26262b] mx-1" />
          <button
            type="button"
            onClick={() => {
              const next = clamp(zoom - 0.35, 1, 4);
              setZoom(next);
              if (next <= 1.02) setPan({ x: 0, y: 0 });
            }}
            className="p-1 rounded hover:bg-[#1e1e23] hover:text-white transition-colors"
            title="Zoom out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono tabular-nums text-[10.5px] w-9 text-center text-[#d4d4d8]">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            onClick={() => setZoom((z) => clamp(z + 0.35, 1, 4))}
            className="p-1 rounded hover:bg-[#1e1e23] hover:text-white transition-colors"
            title="Zoom in"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setZoom(1);
              setPan({ x: 0, y: 0 });
            }}
            className="p-1 rounded hover:bg-[#1e1e23] hover:text-white transition-colors"
            title="Fit view"
          >
            {zoom > 1.02 ? <RotateCcw className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>
    </div>
  );
};
