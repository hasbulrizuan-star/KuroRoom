import React, { useRef, useState } from 'react';
import { ChevronDown, ChevronRight, RotateCcw } from 'lucide-react';
import { ColorWheelValue, CurvePoint, ToneCurve } from '../engine/types';
import { buildToneCurveLUT, clamp } from '../engine/toneMath';

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  unit?: string;
  formatValue?: (v: number) => string;
  onChange: (v: number) => void;
  onCommit?: () => void;
}

export const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue = 0,
  unit = '',
  formatValue,
  onChange,
  onCommit,
}) => {
  const display = formatValue
    ? formatValue(value)
    : `${step < 1 ? (value > 0 ? `+${value.toFixed(2)}` : value.toFixed(2)) : value > 0 && min < 0 ? `+${Math.round(value)}` : Math.round(value)}${unit}`;

  const isDirty = Math.abs(value - defaultValue) > (step < 1 ? 0.005 : 0.2);

  return (
    <div className="space-y-0.5 py-0.5">
      <div className="flex items-center justify-between text-[11px] leading-tight">
        <span
          className={`cursor-pointer select-none transition-colors ${isDirty ? 'text-[#f4f4f6]' : 'text-[#a1a1aa] hover:text-[#e4e4e7]'}`}
          title="Double-click to reset"
          onDoubleClick={() => {
            onChange(defaultValue);
            onCommit?.();
          }}
        >
          {label}
        </span>
        <span className={`font-mono tabular-nums text-[10.5px] ${isDirty ? 'text-[#e85d2a]' : 'text-[#8e8e98]'}`}>
          {display}
        </span>
      </div>
      <input
        type="range"
        className="kuro-slider"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        onMouseUp={() => onCommit?.()}
        onTouchEnd={() => onCommit?.()}
        onDoubleClick={() => {
          onChange(defaultValue);
          onCommit?.();
        }}
      />
    </div>
  );
};

interface AccordionProps {
  title: string;
  defaultOpen?: boolean;
  rightAction?: React.ReactNode;
  children: React.ReactNode;
}

export const AccordionSection: React.FC<AccordionProps> = ({
  title,
  defaultOpen = true,
  rightAction,
  children,
}) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-b border-[#242429]">
      <div className="flex items-center justify-between px-3 py-2 hover:bg-[#1a1a1e] transition-colors">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          className="flex items-center gap-1.5 text-[11.5px] font-semibold text-[#e4e4e7] tracking-wide whitespace-nowrap shrink-0 flex-1 text-left"
        >
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-[#8e8e98]" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-[#8e8e98]" />
          )}
          <span>{title}</span>
        </button>
        {rightAction && <div className="shrink-0">{rightAction}</div>}
      </div>
      {open && <div className="px-3 pb-3 pt-1 space-y-2">{children}</div>}
    </div>
  );
};

interface HistogramProps {
  histogram: { r: Uint32Array; g: Uint32Array; b: Uint32Array; luma: Uint32Array } | null;
  showClipHigh: boolean;
  showClipLow: boolean;
  onToggleClipHigh: () => void;
  onToggleClipLow: () => void;
  highlightClipPct?: number;
  shadowClipPct?: number;
}

export const LiveHistogram: React.FC<HistogramProps> = ({
  histogram,
  showClipHigh,
  showClipLow,
  onToggleClipHigh,
  onToggleClipLow,
  highlightClipPct = 0,
  shadowClipPct = 0,
}) => {
  const w = 256;
  const h = 76;

  const buildPath = (bins: Uint32Array, maxVal: number): string => {
    const pts: string[] = [`M 0 ${h}`];
    for (let i = 0; i < 256; i++) {
      const y = h - Math.min(1, bins[i] / maxVal) * (h - 6);
      pts.push(`L ${i} ${y.toFixed(1)}`);
    }
    pts.push(`L 255 ${h} Z`);
    return pts.join(' ');
  };

  let maxVal = 100;
  if (histogram) {
    maxVal = 1;
    for (let i = 4; i < 252; i++) {
      maxVal = Math.max(maxVal, histogram.r[i], histogram.g[i], histogram.b[i], histogram.luma[i]);
    }
  }

  return (
    <div className="px-3 pt-3 pb-2 border-b border-[#242429]">
      <div className="relative bg-[#0d0d0f] border border-[#232328] rounded overflow-hidden">
        <svg viewBox={`0 0 ${w} ${h}`} className="w-full h-[76px] block" preserveAspectRatio="none">
          {/* Grid lines */}
          {[64, 128, 192].map((x) => (
            <line key={x} x1={x} y1={0} x2={x} y2={h} stroke="#1f1f24" strokeWidth={1} />
          ))}
          {histogram && (
            <>
              <path d={buildPath(histogram.luma, maxVal)} fill="rgba(228,228,231,0.16)" />
              <path d={buildPath(histogram.r, maxVal)} fill="rgba(235,87,87,0.34)" />
              <path d={buildPath(histogram.g, maxVal)} fill="rgba(76,199,115,0.28)" />
              <path d={buildPath(histogram.b, maxVal)} fill="rgba(69,144,245,0.34)" />
            </>
          )}
        </svg>
        <button
          type="button"
          onClick={onToggleClipLow}
          title={`Toggle shadow clipping warning (${shadowClipPct.toFixed(1)}%)`}
          className={`absolute top-1.5 left-1.5 px-1 py-0.5 text-[9px] font-mono tabular-nums rounded border transition-colors ${
            showClipLow
              ? 'bg-[#2563eb] border-[#60a5fa] text-white'
              : 'bg-[#141416]/80 border-[#2c2c32] text-[#a1a1aa] hover:text-white'
          }`}
        >
          {shadowClipPct.toFixed(1)}%
        </button>
        <button
          type="button"
          onClick={onToggleClipHigh}
          title={`Toggle highlight clipping warning (${highlightClipPct.toFixed(1)}%)`}
          className={`absolute top-1.5 right-1.5 px-1 py-0.5 text-[9px] font-mono tabular-nums rounded border transition-colors ${
            showClipHigh
              ? 'bg-[#dc2626] border-[#f87171] text-white'
              : 'bg-[#141416]/80 border-[#2c2c32] text-[#a1a1aa] hover:text-white'
          }`}
        >
          {highlightClipPct.toFixed(1)}%
        </button>
      </div>
    </div>
  );
};

interface ToneCurveEditorProps {
  curve: ToneCurve;
  onChange: (next: ToneCurve) => void;
  onCommit?: () => void;
}

export const ToneCurveEditor: React.FC<ToneCurveEditorProps> = ({ curve, onChange, onCommit }) => {
  const [channel, setChannel] = useState<'master' | 'red' | 'green' | 'blue'>('master');
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const pts = curve[channel];
  const lut = buildToneCurveLUT(pts);
  const strokeColor =
    channel === 'master' ? '#f4f4f6' : channel === 'red' ? '#ef4444' : channel === 'green' ? '#22c55e' : '#3b82f6';

  const toNorm = (e: React.PointerEvent<SVGSVGElement>) => {
    const rect = svgRef.current!.getBoundingClientRect();
    return {
      x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
      y: clamp(1 - (e.clientY - rect.top) / rect.height, 0, 1),
    };
  };

  const updateChannel = (nextPts: CurvePoint[]) => {
    onChange({ ...curve, [channel]: nextPts });
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const p = toNorm(e);
    const hitIdx = pts.findIndex((pt) => Math.hypot(pt.x - p.x, pt.y - p.y) < 0.08);
    if (hitIdx >= 0) {
      setDragIdx(hitIdx);
      (e.target as Element).setPointerCapture(e.pointerId);
    } else if (pts.length < 7) {
      const next = [...pts, p].sort((a, b) => a.x - b.x);
      const newIdx = next.findIndex((pt) => pt.x === p.x && pt.y === p.y);
      updateChannel(next);
      setDragIdx(newIdx);
      (e.target as Element).setPointerCapture(e.pointerId);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (dragIdx === null) return;
    const p = toNorm(e);
    const next = pts.map((pt, i) => {
      if (i !== dragIdx) return pt;
      const minX = i === 0 ? 0 : pts[i - 1].x + 0.03;
      const maxX = i === pts.length - 1 ? 1 : pts[i + 1].x - 0.03;
      return { x: i === 0 ? 0 : i === pts.length - 1 ? 1 : clamp(p.x, minX, maxX), y: p.y };
    });
    updateChannel(next);
  };

  const handlePointerUp = () => {
    if (dragIdx !== null) {
      setDragIdx(null);
      onCommit?.();
    }
  };

  const pathD = Array.from(lut)
    .filter((_, i) => i % 4 === 0 || i === 255)
    .map((y, idx, arr) => {
      const x = idx === arr.length - 1 ? 200 : (idx * 4 * 200) / 255;
      return `${idx === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${((1 - y) * 140).toFixed(1)}`;
    })
    .join(' ');

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1">
          {(['master', 'red', 'green', 'blue'] as const).map((ch) => (
            <button
              key={ch}
              type="button"
              onClick={() => setChannel(ch)}
              className={`px-2 py-0.5 text-[10.5px] font-medium rounded transition-colors capitalize ${
                channel === ch
                  ? 'bg-[#2a2a30] text-white'
                  : 'text-[#8e8e98] hover:text-[#e4e4e7]'
              }`}
            >
              {ch === 'master' ? 'RGB' : ch[0].toUpperCase()}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => {
            updateChannel([
              { x: 0, y: 0 },
              { x: 1, y: 1 },
            ]);
            onCommit?.();
          }}
          className="text-[#8e8e98] hover:text-white p-0.5 transition-colors"
          title="Reset channel curve"
        >
          <RotateCcw className="w-3 h-3" />
        </button>
      </div>
      <svg
        ref={svgRef}
        viewBox="0 0 200 140"
        className="w-full h-[132px] bg-[#0d0d0f] border border-[#242429] rounded cursor-crosshair touch-none"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onDoubleClick={() => {
          updateChannel([
            { x: 0, y: 0 },
            { x: 1, y: 1 },
          ]);
          onCommit?.();
        }}
      >
        {[50, 100, 150].map((x) => (
          <line key={x} x1={x} y1={0} x2={x} y2={140} stroke="#1d1d22" strokeWidth={1} />
        ))}
        {[35, 70, 105].map((y) => (
          <line key={y} x1={0} y1={y} x2={200} y2={y} stroke="#1d1d22" strokeWidth={1} />
        ))}
        <line x1={0} y1={140} x2={200} y2={0} stroke="#2c2c34" strokeWidth={1} strokeDasharray="3 3" />
        <path d={pathD} fill="none" stroke={strokeColor} strokeWidth={1.8} />
        {pts.map((pt, idx) => (
          <circle
            key={idx}
            cx={pt.x * 200}
            cy={(1 - pt.y) * 140}
            r={dragIdx === idx ? 5 : 4}
            fill="#0b0b0c"
            stroke={strokeColor}
            strokeWidth={1.8}
          />
        ))}
      </svg>
    </div>
  );
};

interface ColorWheelProps {
  label: string;
  value: ColorWheelValue;
  onChange: (next: ColorWheelValue) => void;
  onCommit?: () => void;
}

export const ColorWheelControl: React.FC<ColorWheelProps> = ({ label, value, onChange, onCommit }) => {
  const ref = useRef<HTMLDivElement | null>(null);
  const dragging = useRef(false);

  const updateFromPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = ref.current!.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const r = rect.width / 2;
    const dx = (e.clientX - cx) / r;
    const dy = (e.clientY - cy) / r;
    const sat = Math.min(1, Math.hypot(dx, dy)) * 100;
    const hue = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    onChange({ ...value, hue: Math.round(hue), sat: Math.round(sat) });
  };

  const rad = (value.hue * Math.PI) / 180;
  const dist = (value.sat / 100) * 34;
  const px = 40 + Math.cos(rad) * dist;
  const py = 40 + Math.sin(rad) * dist;

  return (
    <div className="flex flex-col items-center gap-1">
      <div
        ref={ref}
        className="relative w-[80px] h-[80px] rounded-full border border-[#2f2f36] cursor-crosshair touch-none select-none"
        style={{
          background:
            'radial-gradient(circle, rgba(24,24,28,0.92) 0%, rgba(24,24,28,0.22) 72%, rgba(24,24,28,0.0) 100%), conic-gradient(from 90deg, #ff5555, #ffdd55, #55ff88, #55ddff, #6666ff, #ff55dd, #ff5555)',
        }}
        onPointerDown={(e) => {
          dragging.current = true;
          (e.target as Element).setPointerCapture(e.pointerId);
          updateFromPointer(e);
        }}
        onPointerMove={(e) => {
          if (dragging.current) updateFromPointer(e);
        }}
        onPointerUp={() => {
          if (dragging.current) {
            dragging.current = false;
            onCommit?.();
          }
        }}
        onDoubleClick={() => {
          onChange({ hue: 0, sat: 0, luma: 0 });
          onCommit?.();
        }}
      >
        <div
          className="absolute w-2.5 h-2.5 -ml-[5px] -mt-[5px] rounded-full border-2 border-white bg-[#0b0b0c] pointer-events-none"
          style={{ left: `${px}px`, top: `${py}px` }}
        />
      </div>
      <span className="text-[10.5px] text-[#b4b4bc] font-medium">{label}</span>
      <input
        type="range"
        className="kuro-slider !h-3 w-[76px]"
        min={-100}
        max={100}
        value={value.luma}
        onChange={(e) => onChange({ ...value, luma: parseFloat(e.target.value) })}
        onMouseUp={() => onCommit?.()}
      />
    </div>
  );
};
