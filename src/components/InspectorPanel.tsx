import React, { useRef, useState } from 'react';
import {
  RotateCcw,
  RotateCw,
  FlipHorizontal,
  FlipVertical,
  Pipette,
  Plus,
  Trash2,
  Eye,
  EyeOff,
  Upload,
  Download,
  Bookmark,
} from 'lucide-react';
import {
  Adjustments,
  CullCriteria,
  CustomLut,
  GradingPreset,
  HSLBandKey,
  MaskCategory,
  MaskLayer,
  MaskPreset,
  MaskTargetId,
  PhotoItem,
  UserPreset,
} from '../engine/types';
import { HSL_BANDS, warmthToKelvin } from '../engine/toneMath';
import { FILM_PROFILES, WB_PRESETS } from '../engine/profiles';
import { MASK_CATEGORIES, MASK_TARGETS } from '../engine/masking';
import { evaluatePhotoCullCV } from '../engine/localLlm';
import {
  AccordionSection,
  ColorWheelControl,
  LiveHistogram,
  SliderRow,
  ToneCurveEditor,
} from './DarkroomControls';

interface InspectorPanelProps {
  photo: PhotoItem;
  adjustments: Adjustments;
  histogram: { r: Uint32Array; g: Uint32Array; b: Uint32Array; luma: Uint32Array } | null;
  customLuts: CustomLut[];
  userPresets: UserPreset[];
  maskPresets: MaskPreset[];
  gradingPresets: GradingPreset[];
  showClipHigh: boolean;
  showClipLow: boolean;
  eyedropperActive: boolean;
  activeMaskId: string | null;
  showMaskOverlay: boolean;
  brushMode: boolean;
  brushSize: number;
  brushFeather: number;
  brushFlow: number;
  brushErase: boolean;
  onToggleClipHigh: () => void;
  onToggleClipLow: () => void;
  onToggleEyedropper: () => void;
  onChange: (next: Adjustments) => void;
  onCommit: (next?: Adjustments) => void;
  onAutoTone: () => void;
  onAutoWB: () => void;
  onResetAll: () => void;
  onUploadLut: (file: File) => void;
  onAddMask: (target: MaskTargetId) => void;
  onSelectMask: (id: string | null) => void;
  onDeleteMask: (id: string) => void;
  onUpdateMask: (id: string, fn: (m: MaskLayer) => MaskLayer) => void;
  onToggleMaskOverlay: () => void;
  onBrushSettings: (patch: { mode?: boolean; size?: number; feather?: number; flow?: number; erase?: boolean }) => void;
  onSaveUserPreset: (name: string) => void;
  onApplyUserPreset: (preset: UserPreset) => void;
  onDeleteUserPreset: (id: string) => void;
  onExportPresetsBundle: () => void;
  onImportPresetsBundle: (file: File) => void;
  onApplyMaskPreset: (maskId: string, preset: MaskPreset) => void;
  onSaveMaskPreset: (name: string, mask: MaskLayer) => void;
  onSaveGradingPreset: (name: string) => void;
  onApplyGradingPreset: (preset: GradingPreset) => void;
  allPhotos: PhotoItem[];
  cullCriteria: CullCriteria;
  onOpenCullCriteria: () => void;
}

const BAND_COLORS: Record<HSLBandKey, string> = {
  red: '#ef4444',
  orange: '#f97316',
  yellow: '#eab308',
  green: '#22c55e',
  aqua: '#06b6d4',
  blue: '#3b82f6',
  purple: '#a855f7',
  magenta: '#ec4899',
};

const ASPECT_OPTIONS = ['free', '1:1', '4:3', '3:2', '16:9', '4:5'];

export const InspectorPanel: React.FC<InspectorPanelProps> = ({
  photo,
  adjustments: adj,
  histogram,
  customLuts,
  userPresets,
  maskPresets,
  gradingPresets,
  showClipHigh,
  showClipLow,
  eyedropperActive,
  activeMaskId,
  showMaskOverlay,
  brushMode,
  brushSize,
  brushFeather,
  brushFlow,
  brushErase,
  onToggleClipHigh,
  onToggleClipLow,
  onToggleEyedropper,
  onChange,
  onCommit,
  onAutoTone,
  onAutoWB,
  onResetAll,
  onUploadLut,
  onAddMask,
  onSelectMask,
  onDeleteMask,
  onUpdateMask,
  onToggleMaskOverlay,
  onBrushSettings,
  onSaveUserPreset,
  onApplyUserPreset,
  onDeleteUserPreset,
  onExportPresetsBundle,
  onImportPresetsBundle,
  onApplyMaskPreset,
  onSaveMaskPreset,
  onSaveGradingPreset,
  onApplyGradingPreset,
  allPhotos,
  cullCriteria,
  onOpenCullCriteria,
}) => {
  const [tab, setTab] = useState<'edit' | 'masks' | 'presets' | 'info'>('edit');
  const [hslBand, setHslBand] = useState<HSLBandKey>('orange');
  const [maskCategory, setMaskCategory] = useState<MaskCategory>('people');
  const [presetName, setPresetName] = useState('');
  const [gradingName, setGradingName] = useState('');
  const [maskPresetName, setMaskPresetName] = useState('');
  const lutInputRef = useRef<HTMLInputElement | null>(null);
  const bundleInputRef = useRef<HTMLInputElement | null>(null);

  const patch = (partial: Partial<Adjustments>) => {
    onChange({ ...adj, ...partial });
  };

  const activeMask = adj.masks.find((m) => m.id === activeMaskId) || adj.masks[0] || null;
  const targetsForCat = MASK_TARGETS.filter((t) => t.category === maskCategory);

  return (
    <aside className="w-[304px] shrink-0 bg-[#141416] border-l border-[#242429] flex flex-col min-h-0 h-full">
      {/* Live Histogram */}
      <LiveHistogram
        histogram={histogram}
        showClipHigh={showClipHigh}
        showClipLow={showClipLow}
        onToggleClipHigh={onToggleClipHigh}
        onToggleClipLow={onToggleClipLow}
        highlightClipPct={photo.cv?.highlightClipPct || 0}
        shadowClipPct={photo.cv?.shadowClipPct || 0}
      />

      {/* Quiet EXIF Telemetry Line */}
      <div className="px-3 py-1.5 border-b border-[#242429] flex items-center justify-between text-[10.5px] font-mono tabular-nums text-[#8e8e98]">
        <span>ISO {photo.exif.iso}</span>
        <span>{photo.exif.aperture}</span>
        <span>{photo.exif.shutterSpeed}</span>
        <span>{photo.exif.focalLength}</span>
      </div>

      {/* Inspector Mode Tabs */}
      <div className="grid grid-cols-4 border-b border-[#242429] bg-[#111113]">
        {([
          ['edit', 'Edit'],
          ['masks', `Masks${adj.masks.length > 0 ? ` (${adj.masks.length})` : ''}`],
          ['presets', 'Presets'],
          ['info', 'Info'],
        ] as const).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`py-2 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 border-b-2 ${
              tab === id
                ? 'border-[#e85d2a] text-white bg-[#17171a]'
                : 'border-transparent text-[#8e8e98] hover:text-[#e4e4e7]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Scrollable Inspector Body */}
      <div className="flex-1 overflow-y-auto min-h-0">
        {tab === 'edit' && (
          <>
            {/* One-Click Auto Controls */}
            <div className="px-3 py-2.5 border-b border-[#242429] space-y-1.5">
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={onAutoTone}
                  className="py-1.5 px-2 text-[11px] font-medium bg-[#1f1f24] hover:bg-[#2a2a31] text-white border border-[#2f2f37] rounded transition-colors whitespace-nowrap"
                >
                  Auto Tone
                </button>
                <button
                  type="button"
                  onClick={onAutoWB}
                  className="py-1.5 px-2 text-[11px] font-medium bg-[#1f1f24] hover:bg-[#2a2a31] text-white border border-[#2f2f37] rounded transition-colors whitespace-nowrap"
                >
                  Auto WB
                </button>
                <button
                  type="button"
                  onClick={onResetAll}
                  className="py-1.5 px-2 text-[11px] font-medium bg-transparent hover:bg-[#1e1e23] text-[#a1a1aa] hover:text-white border border-[#29292f] rounded transition-colors whitespace-nowrap"
                >
                  Reset
                </button>
              </div>
              {photo.cv && (
                <p className="text-[10.5px] text-[#8e8e98] leading-snug">
                  {photo.cv.wb.summary}
                  {photo.cv.face.detected ? ` · ${photo.cv.face.skinCategory} skin (${photo.cv.face.itaDeg}°)` : ''}
                </p>
              )}
            </div>

            {/* Film Simulations & Custom 3D LUT */}
            <AccordionSection title="Film & LUT" defaultOpen={true}>
              <div className="grid grid-cols-3 gap-1">
                {FILM_PROFILES.map((prof) => {
                  const active = adj.profileId === prof.id;
                  return (
                    <button
                      key={prof.id}
                      type="button"
                      onClick={() => {
                        const next = { ...adj, profileId: prof.id, bw: prof.bw };
                        onChange(next);
                        onCommit(next);
                      }}
                      title={prof.description}
                      className={`px-1.5 py-1.5 text-[10.5px] rounded border text-left truncate transition-colors ${
                        active
                          ? 'bg-[#e85d2a]/16 border-[#e85d2a] text-white font-medium'
                          : 'bg-[#1a1a1e] border-[#27272d] text-[#a1a1aa] hover:text-white hover:border-[#3c3c45]'
                      }`}
                    >
                      {prof.shortName}
                    </button>
                  );
                })}
              </div>
              {adj.profileId !== 'natural' && (
                <SliderRow
                  label="Profile Strength"
                  value={adj.profileStrength}
                  min={0}
                  max={100}
                  defaultValue={100}
                  unit="%"
                  onChange={(v) => patch({ profileStrength: v })}
                  onCommit={() => onCommit()}
                />
              )}
              <div className="pt-1 flex items-center gap-1.5">
                <select
                  value={adj.lutId || ''}
                  onChange={(e) => {
                    const next = { ...adj, lutId: e.target.value || null };
                    onChange(next);
                    onCommit(next);
                  }}
                  className="flex-1 min-w-0 bg-[#1a1a1e] border border-[#2a2a31] rounded px-2 py-1 text-[11px] text-[#e4e4e7] focus:outline-none focus:border-[#e85d2a]"
                >
                  <option value="">No .cube 3D LUT</option>
                  {customLuts.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} ({l.size}³)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => lutInputRef.current?.click()}
                  className="px-2 py-1 text-[10.5px] bg-[#1f1f24] hover:bg-[#2a2a31] border border-[#2f2f37] rounded text-[#e4e4e7] flex items-center gap-1 whitespace-nowrap shrink-0"
                  title="Import .cube 3D LUT"
                >
                  <Upload className="w-3 h-3" />
                  <span>LUT</span>
                </button>
                <input
                  ref={lutInputRef}
                  type="file"
                  accept=".cube"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) onUploadLut(f);
                    e.target.value = '';
                  }}
                />
              </div>
              {adj.lutId && (
                <SliderRow
                  label="LUT Strength"
                  value={adj.lutStrength}
                  min={0}
                  max={100}
                  defaultValue={100}
                  unit="%"
                  onChange={(v) => patch({ lutStrength: v })}
                  onCommit={() => onCommit()}
                />
              )}
            </AccordionSection>

            {/* Light (Strictly Monotonic Linear-Light Tone Pipeline) */}
            <AccordionSection title="Light" defaultOpen={true}>
              <SliderRow
                label="Exposure"
                value={adj.exposure}
                min={-4}
                max={4}
                step={0.05}
                unit=" EV"
                onChange={(v) => patch({ exposure: v })}
                onCommit={() => onCommit()}
              />
              <SliderRow
                label="Contrast"
                value={adj.contrast}
                min={-100}
                max={100}
                onChange={(v) => patch({ contrast: v })}
                onCommit={() => onCommit()}
              />
              <SliderRow
                label="Highlights"
                value={adj.highlights}
                min={-100}
                max={100}
                onChange={(v) => patch({ highlights: v })}
                onCommit={() => onCommit()}
              />
              <SliderRow
                label="Shadows"
                value={adj.shadows}
                min={-100}
                max={100}
                onChange={(v) => patch({ shadows: v })}
                onCommit={() => onCommit()}
              />
              <SliderRow
                label="Whites"
                value={adj.whites}
                min={-100}
                max={100}
                onChange={(v) => patch({ whites: v })}
                onCommit={() => onCommit()}
              />
              <SliderRow
                label="Blacks"
                value={adj.blacks}
                min={-100}
                max={100}
                onChange={(v) => patch({ blacks: v })}
                onCommit={() => onCommit()}
              />
              <div className="pt-2">
                <span className="block text-[10.5px] text-[#a1a1aa] mb-1">Tone Curve</span>
                <ToneCurveEditor
                  curve={adj.toneCurve}
                  onChange={(tc) => patch({ toneCurve: tc })}
                  onCommit={() => onCommit()}
                />
              </div>
            </AccordionSection>

            {/* Color, WB, 8-Band HSL, 3-Way Grading */}
            <AccordionSection
              title="Color"
              defaultOpen={true}
              rightAction={
                <button
                  type="button"
                  onClick={onToggleEyedropper}
                  className={`p-1 rounded transition-colors ${
                    eyedropperActive ? 'bg-[#e85d2a] text-white' : 'text-[#8e8e98] hover:text-white'
                  }`}
                  title="Eyedropper WB picker"
                >
                  <Pipette className="w-3.5 h-3.5" />
                </button>
              }
            >
              <div className="grid grid-cols-3 gap-1 pb-1">
                {WB_PRESETS.map((wp) => (
                  <button
                    key={wp.id}
                    type="button"
                    onClick={() => {
                      const next = {
                        ...adj,
                        warmth: wp.warmth,
                        tint: wp.tint,
                        temperature: warmthToKelvin(wp.warmth),
                      };
                      onChange(next);
                      onCommit(next);
                    }}
                    className="py-1 text-[10px] rounded bg-[#1a1a1e] hover:bg-[#25252b] text-[#a1a1aa] hover:text-white border border-[#27272d] transition-colors whitespace-nowrap"
                  >
                    {wp.label}
                  </button>
                ))}
              </div>
              <SliderRow
                label="Warmth"
                value={adj.warmth}
                min={-100}
                max={100}
                formatValue={(v) => `${warmthToKelvin(v)}K (${v > 0 ? `+${Math.round(v)}` : Math.round(v)})`}
                onChange={(v) => patch({ warmth: v, temperature: warmthToKelvin(v) })}
                onCommit={() => onCommit()}
              />
              <SliderRow
                label="Tint"
                value={adj.tint}
                min={-100}
                max={100}
                onChange={(v) => patch({ tint: v })}
                onCommit={() => onCommit()}
              />
              <SliderRow
                label="Vibrance"
                value={adj.vibrance}
                min={-100}
                max={100}
                onChange={(v) => patch({ vibrance: v })}
                onCommit={() => onCommit()}
              />
              <SliderRow
                label="Saturation"
                value={adj.saturation}
                min={-100}
                max={100}
                onChange={(v) => patch({ saturation: v })}
                onCommit={() => onCommit()}
              />
              <label className="flex items-center justify-between text-[11px] text-[#a1a1aa] py-1 cursor-pointer">
                <span>Black &amp; White</span>
                <input
                  type="checkbox"
                  checked={adj.bw}
                  onChange={(e) => {
                    const next = { ...adj, bw: e.target.checked };
                    onChange(next);
                    onCommit(next);
                  }}
                  className="accent-[#e85d2a]"
                />
              </label>

              {/* 8-Band HSL */}
              <div className="pt-2 border-t border-[#222227] space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-medium text-[#b4b4bc]">8-Band HSL</span>
                  <span className="text-[10px] capitalize text-[#8e8e98]">{hslBand}</span>
                </div>
                <div className="grid grid-cols-8 gap-1">
                  {HSL_BANDS.map((band) => (
                    <button
                      key={band}
                      type="button"
                      onClick={() => setHslBand(band)}
                      title={band}
                      className={`h-4 rounded-sm transition-transform ${
                        hslBand === band ? 'ring-1 ring-white scale-110' : 'opacity-65 hover:opacity-100'
                      }`}
                      style={{ backgroundColor: BAND_COLORS[band] }}
                    />
                  ))}
                </div>
                <SliderRow
                  label="Hue"
                  value={adj.hsl[hslBand].hue}
                  min={-100}
                  max={100}
                  onChange={(v) => patch({ hsl: { ...adj.hsl, [hslBand]: { ...adj.hsl[hslBand], hue: v } } })}
                  onCommit={() => onCommit()}
                />
                <SliderRow
                  label="Saturation"
                  value={adj.hsl[hslBand].sat}
                  min={-100}
                  max={100}
                  onChange={(v) => patch({ hsl: { ...adj.hsl, [hslBand]: { ...adj.hsl[hslBand], sat: v } } })}
                  onCommit={() => onCommit()}
                />
                <SliderRow
                  label="Luminance"
                  value={adj.hsl[hslBand].luma}
                  min={-100}
                  max={100}
                  onChange={(v) => patch({ hsl: { ...adj.hsl, [hslBand]: { ...adj.hsl[hslBand], luma: v } } })}
                  onCommit={() => onCommit()}
                />
              </div>

              {/* 3-Way Color Grading Wheels */}
              <div className="pt-2 border-t border-[#222227] space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10.5px] font-medium text-[#b4b4bc]">Color Grading</span>
                  <button
                    type="button"
                    onClick={() => {
                      const next = {
                        ...adj,
                        grading: {
                          shadows: { hue: 0, sat: 0, luma: 0 },
                          midtones: { hue: 0, sat: 0, luma: 0 },
                          highlights: { hue: 0, sat: 0, luma: 0 },
                          balance: 0,
                        },
                      };
                      onChange(next);
                      onCommit(next);
                    }}
                    className="text-[10px] text-[#8e8e98] hover:text-white"
                  >
                    Reset
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-1">
                  <ColorWheelControl
                    label="Shadows"
                    value={adj.grading.shadows}
                    onChange={(v) => patch({ grading: { ...adj.grading, shadows: v } })}
                    onCommit={() => onCommit()}
                  />
                  <ColorWheelControl
                    label="Midtones"
                    value={adj.grading.midtones}
                    onChange={(v) => patch({ grading: { ...adj.grading, midtones: v } })}
                    onCommit={() => onCommit()}
                  />
                  <ColorWheelControl
                    label="Highlights"
                    value={adj.grading.highlights}
                    onChange={(v) => patch({ grading: { ...adj.grading, highlights: v } })}
                    onCommit={() => onCommit()}
                  />
                </div>
                <SliderRow
                  label="Balance"
                  value={adj.grading.balance}
                  min={-100}
                  max={100}
                  onChange={(v) => patch({ grading: { ...adj.grading, balance: v } })}
                  onCommit={() => onCommit()}
                />
                <div className="flex flex-wrap gap-1 pt-0.5">
                  {gradingPresets.map((gp) => (
                    <button
                      key={gp.id}
                      type="button"
                      onClick={() => onApplyGradingPreset(gp)}
                      className="px-1.5 py-0.5 text-[10px] bg-[#1a1a1e] hover:bg-[#25252b] text-[#a1a1aa] hover:text-white border border-[#27272d] rounded"
                    >
                      {gp.name}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <input
                    type="text"
                    value={gradingName}
                    onChange={(e) => setGradingName(e.target.value)}
                    placeholder="Save grading look..."
                    className="flex-1 min-w-0 bg-[#0e0e10] border border-[#27272d] rounded px-2 py-1 text-[10.5px] text-white placeholder:text-[#666670] focus:outline-none focus:border-[#e85d2a]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!gradingName.trim()) return;
                      onSaveGradingPreset(gradingName.trim());
                      setGradingName('');
                    }}
                    className="px-2 py-1 text-[10px] bg-[#1f1f24] hover:bg-[#2a2a31] text-white border border-[#2f2f37] rounded whitespace-nowrap"
                  >
                    Save
                  </button>
                </div>
              </div>
            </AccordionSection>

            {/* Effects & Golden-Angle Disc Bokeh */}
            <AccordionSection title="Effects" defaultOpen={false}>
              <SliderRow label="Texture" value={adj.texture} min={-100} max={100} onChange={(v) => patch({ texture: v })} onCommit={() => onCommit()} />
              <SliderRow label="Clarity" value={adj.clarity} min={-100} max={100} onChange={(v) => patch({ clarity: v })} onCommit={() => onCommit()} />
              <SliderRow label="Dehaze" value={adj.dehaze} min={-100} max={100} onChange={(v) => patch({ dehaze: v })} onCommit={() => onCommit()} />
              <SliderRow label="Film Grain" value={adj.grainAmount} min={0} max={100} onChange={(v) => patch({ grainAmount: v })} onCommit={() => onCommit()} />
              <SliderRow label="Grain Size" value={adj.grainSize} min={0} max={100} defaultValue={38} onChange={(v) => patch({ grainSize: v })} onCommit={() => onCommit()} />
              <SliderRow label="Halation" value={adj.halation} min={0} max={100} onChange={(v) => patch({ halation: v })} onCommit={() => onCommit()} />
              <SliderRow label="Bloom" value={adj.bloom} min={0} max={100} onChange={(v) => patch({ bloom: v })} onCommit={() => onCommit()} />
              <SliderRow label="Disc Bokeh" value={adj.bokehAmount} min={0} max={100} onChange={(v) => patch({ bokehAmount: v })} onCommit={() => onCommit()} />
              {adj.bokehAmount > 0 && (
                <SliderRow label="Focus Radius" value={adj.bokehFocusRadius} min={10} max={90} defaultValue={38} unit="%" onChange={(v) => patch({ bokehFocusRadius: v })} onCommit={() => onCommit()} />
              )}
              <SliderRow label="Vignette" value={adj.vignetteAmount} min={-100} max={100} onChange={(v) => patch({ vignetteAmount: v })} onCommit={() => onCommit()} />
              <SliderRow label="Midpoint" value={adj.vignetteMidpoint} min={0} max={100} defaultValue={52} onChange={(v) => patch({ vignetteMidpoint: v })} onCommit={() => onCommit()} />
              <SliderRow label="Feather" value={adj.vignetteFeather} min={0} max={100} defaultValue={60} onChange={(v) => patch({ vignetteFeather: v })} onCommit={() => onCommit()} />
            </AccordionSection>

            {/* Detail & Optics */}
            <AccordionSection title="Detail & Optics" defaultOpen={false}>
              <SliderRow label="Sharpening" value={adj.sharpenAmount} min={0} max={100} onChange={(v) => patch({ sharpenAmount: v })} onCommit={() => onCommit()} />
              <SliderRow label="Luminance NR" value={adj.noiseReductionLuma} min={0} max={100} onChange={(v) => patch({ noiseReductionLuma: v })} onCommit={() => onCommit()} />
              <SliderRow label="Color NR" value={adj.noiseReductionColor} min={0} max={100} onChange={(v) => patch({ noiseReductionColor: v })} onCommit={() => onCommit()} />
              <SliderRow label="Lens Distortion" value={adj.lensDistortion} min={-100} max={100} onChange={(v) => patch({ lensDistortion: v })} onCommit={() => onCommit()} />
              <SliderRow label="Chromatic Aberration" value={adj.chromaticAberration} min={-100} max={100} onChange={(v) => patch({ chromaticAberration: v })} onCommit={() => onCommit()} />
            </AccordionSection>

            {/* Crop & Geometry */}
            <AccordionSection title="Crop & Geometry" defaultOpen={false}>
              <div className="grid grid-cols-3 gap-1">
                {ASPECT_OPTIONS.map((asp) => (
                  <button
                    key={asp}
                    type="button"
                    onClick={() => {
                      let w = 1, h = 1, x = 0, y = 0;
                      const imgRatio = photo.width / Math.max(1, photo.height);
                      if (asp !== 'free') {
                        const [aw, ah] = asp.split(':').map(Number);
                        const target = aw / ah;
                        if (target < imgRatio) {
                          w = target / imgRatio;
                          x = (1 - w) / 2;
                        } else {
                          h = imgRatio / target;
                          y = (1 - h) / 2;
                        }
                      }
                      const next = { ...adj, crop: { ...adj.crop, x, y, w, h, aspect: asp } };
                      onChange(next);
                      onCommit(next);
                    }}
                    className={`py-1 text-[10.5px] rounded border capitalize transition-colors ${
                      adj.crop.aspect === asp
                        ? 'bg-[#e85d2a]/16 border-[#e85d2a] text-white'
                        : 'bg-[#1a1a1e] border-[#27272d] text-[#a1a1aa] hover:text-white'
                    }`}
                  >
                    {asp}
                  </button>
                ))}
              </div>
              <SliderRow
                label="Straighten"
                value={adj.crop.straighten}
                min={-45}
                max={45}
                step={0.5}
                unit="°"
                onChange={(v) => patch({ crop: { ...adj.crop, straighten: v } })}
                onCommit={() => onCommit()}
              />
              <div className="grid grid-cols-4 gap-1 pt-1">
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...adj, crop: { ...adj.crop, rotate90: ((adj.crop.rotate90 + 3) % 4) as 0 | 1 | 2 | 3 } };
                    onChange(next);
                    onCommit(next);
                  }}
                  className="py-1.5 flex items-center justify-center rounded bg-[#1a1a1e] hover:bg-[#25252b] border border-[#27272d] text-[#d4d4d8]"
                  title="Rotate left 90°"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...adj, crop: { ...adj.crop, rotate90: ((adj.crop.rotate90 + 1) % 4) as 0 | 1 | 2 | 3 } };
                    onChange(next);
                    onCommit(next);
                  }}
                  className="py-1.5 flex items-center justify-center rounded bg-[#1a1a1e] hover:bg-[#25252b] border border-[#27272d] text-[#d4d4d8]"
                  title="Rotate right 90°"
                >
                  <RotateCw className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...adj, crop: { ...adj.crop, flipH: !adj.crop.flipH } };
                    onChange(next);
                    onCommit(next);
                  }}
                  className={`py-1.5 flex items-center justify-center rounded border ${
                    adj.crop.flipH ? 'bg-[#e85d2a]/20 border-[#e85d2a] text-white' : 'bg-[#1a1a1e] hover:bg-[#25252b] border-[#27272d] text-[#d4d4d8]'
                  }`}
                  title="Flip horizontal"
                >
                  <FlipHorizontal className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...adj, crop: { ...adj.crop, flipV: !adj.crop.flipV } };
                    onChange(next);
                    onCommit(next);
                  }}
                  className={`py-1.5 flex items-center justify-center rounded border ${
                    adj.crop.flipV ? 'bg-[#e85d2a]/20 border-[#e85d2a] text-white' : 'bg-[#1a1a1e] hover:bg-[#25252b] border-[#27272d] text-[#d4d4d8]'
                  }`}
                  title="Flip vertical"
                >
                  <FlipVertical className="w-3.5 h-3.5" />
                </button>
              </div>
            </AccordionSection>
          </>
        )}

        {tab === 'masks' && (
          <div className="p-3 space-y-3">
            {/* 32 Mask Target Picker */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-semibold text-[#f4f4f6]">Add Mask (32 targets)</span>
                <button
                  type="button"
                  onClick={onToggleMaskOverlay}
                  className={`text-[10.5px] px-2 py-0.5 rounded border transition-colors ${
                    showMaskOverlay ? 'bg-[#e85d2a]/20 border-[#e85d2a] text-white' : 'border-[#2c2c32] text-[#a1a1aa] hover:text-white'
                  }`}
                >
                  Overlay
                </button>
              </div>
              <div className="flex flex-wrap gap-1">
                {MASK_CATEGORIES.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setMaskCategory(c.id)}
                    className={`px-2 py-1 text-[10.5px] rounded transition-colors ${
                      maskCategory === c.id ? 'bg-[#2a2a31] text-white font-medium' : 'text-[#8e8e98] hover:text-[#e4e4e7]'
                    }`}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-1 max-h-[156px] overflow-y-auto pr-0.5">
                {targetsForCat.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => onAddMask(t.id)}
                    title={t.description}
                    className="flex items-center gap-1 px-2 py-1.5 text-[10.5px] bg-[#1a1a1e] hover:bg-[#25252b] border border-[#27272d] rounded text-[#d4d4d8] hover:text-white text-left truncate transition-colors"
                  >
                    <Plus className="w-3 h-3 shrink-0 text-[#e85d2a]" />
                    <span className="truncate">{t.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Active Mask Stack */}
            {adj.masks.length > 0 && (
              <div className="pt-2 border-t border-[#242429] space-y-1.5">
                <span className="text-[10.5px] font-medium text-[#a1a1aa]">Active Masks</span>
                {adj.masks.map((m) => {
                  const selected = activeMask?.id === m.id;
                  return (
                    <div
                      key={m.id}
                      onClick={() => onSelectMask(m.id)}
                      className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded border cursor-pointer transition-colors ${
                        selected ? 'bg-[#222228] border-[#e85d2a]' : 'bg-[#18181c] border-[#26262c] hover:border-[#3a3a42]'
                      }`}
                    >
                      <span className="text-[11px] text-[#f4f4f6] truncate flex-1">{m.name}</span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onUpdateMask(m.id, (prev) => ({ ...prev, enabled: !prev.enabled }));
                          }}
                          className="p-0.5 text-[#a1a1aa] hover:text-white"
                          title="Toggle mask"
                        >
                          {m.enabled ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5 opacity-50" />}
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onDeleteMask(m.id);
                          }}
                          className="p-0.5 text-[#a1a1aa] hover:text-[#ef4444]"
                          title="Delete mask"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Selected Mask Controls */}
            {activeMask && (
              <div className="pt-2 border-t border-[#242429] space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-white truncate">{activeMask.name}</span>
                  <label className="flex items-center gap-1.5 text-[10.5px] text-[#a1a1aa] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={activeMask.invert}
                      onChange={(e) => onUpdateMask(activeMask.id, (p) => ({ ...p, invert: e.target.checked }))}
                      className="accent-[#e85d2a]"
                    />
                    <span>Invert</span>
                  </label>
                </div>

                <SliderRow
                  label="Opacity"
                  value={activeMask.opacity}
                  min={0}
                  max={100}
                  defaultValue={100}
                  unit="%"
                  onChange={(v) => onUpdateMask(activeMask.id, (p) => ({ ...p, opacity: v }))}
                />

                {activeMask.target === 'manual_brush' && (
                  <div className="bg-[#18181c] border border-[#26262c] rounded p-2 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => onBrushSettings({ mode: !brushMode })}
                        className={`px-2 py-1 text-[10.5px] font-medium rounded border ${
                          brushMode ? 'bg-[#e85d2a] border-[#e85d2a] text-white' : 'bg-[#222228] border-[#32323a] text-[#e4e4e7]'
                        }`}
                      >
                        {brushMode ? 'Painting Active' : 'Enable Brush'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onBrushSettings({ erase: !brushErase })}
                        className={`px-2 py-1 text-[10.5px] rounded border ${
                          brushErase ? 'bg-[#2a2a31] border-white text-white' : 'border-[#2d2d34] text-[#a1a1aa]'
                        }`}
                      >
                        {brushErase ? 'Erase' : 'Add'}
                      </button>
                    </div>
                    <SliderRow label="Size" value={Math.round(brushSize * 100)} min={2} max={30} defaultValue={10} onChange={(v) => onBrushSettings({ size: v / 100 })} />
                    <SliderRow label="Feather" value={Math.round(brushFeather * 100)} min={5} max={95} defaultValue={55} unit="%" onChange={(v) => onBrushSettings({ feather: v / 100 })} />
                    <SliderRow label="Flow" value={Math.round(brushFlow * 100)} min={10} max={100} defaultValue={80} unit="%" onChange={(v) => onBrushSettings({ flow: v / 100 })} />
                  </div>
                )}

                {/* Mask Presets */}
                <div className="flex flex-wrap gap-1">
                  {maskPresets.map((mp) => (
                    <button
                      key={mp.id}
                      type="button"
                      onClick={() => onApplyMaskPreset(activeMask.id, mp)}
                      className="px-1.5 py-0.5 text-[10px] bg-[#1a1a1e] hover:bg-[#25252b] text-[#a1a1aa] hover:text-white border border-[#27272d] rounded"
                    >
                      {mp.name}
                    </button>
                  ))}
                </div>

                {/* Local Adjustments */}
                <div className="space-y-0.5">
                  <SliderRow label="Exposure" value={activeMask.adjustments.exposure} min={-4} max={4} step={0.05} unit=" EV" onChange={(v) => onUpdateMask(activeMask.id, (p) => ({ ...p, adjustments: { ...p.adjustments, exposure: v } }))} />
                  <SliderRow label="Contrast" value={activeMask.adjustments.contrast} min={-100} max={100} onChange={(v) => onUpdateMask(activeMask.id, (p) => ({ ...p, adjustments: { ...p.adjustments, contrast: v } }))} />
                  <SliderRow label="Highlights" value={activeMask.adjustments.highlights} min={-100} max={100} onChange={(v) => onUpdateMask(activeMask.id, (p) => ({ ...p, adjustments: { ...p.adjustments, highlights: v } }))} />
                  <SliderRow label="Shadows" value={activeMask.adjustments.shadows} min={-100} max={100} onChange={(v) => onUpdateMask(activeMask.id, (p) => ({ ...p, adjustments: { ...p.adjustments, shadows: v } }))} />
                  <SliderRow label="Whites" value={activeMask.adjustments.whites} min={-100} max={100} onChange={(v) => onUpdateMask(activeMask.id, (p) => ({ ...p, adjustments: { ...p.adjustments, whites: v } }))} />
                  <SliderRow label="Blacks" value={activeMask.adjustments.blacks} min={-100} max={100} onChange={(v) => onUpdateMask(activeMask.id, (p) => ({ ...p, adjustments: { ...p.adjustments, blacks: v } }))} />
                  <SliderRow label="Warmth" value={activeMask.adjustments.warmth} min={-100} max={100} onChange={(v) => onUpdateMask(activeMask.id, (p) => ({ ...p, adjustments: { ...p.adjustments, warmth: v } }))} />
                  <SliderRow label="Tint" value={activeMask.adjustments.tint} min={-100} max={100} onChange={(v) => onUpdateMask(activeMask.id, (p) => ({ ...p, adjustments: { ...p.adjustments, tint: v } }))} />
                  <SliderRow label="Vibrance" value={activeMask.adjustments.vibrance} min={-100} max={100} onChange={(v) => onUpdateMask(activeMask.id, (p) => ({ ...p, adjustments: { ...p.adjustments, vibrance: v } }))} />
                  <SliderRow label="Saturation" value={activeMask.adjustments.saturation} min={-100} max={100} onChange={(v) => onUpdateMask(activeMask.id, (p) => ({ ...p, adjustments: { ...p.adjustments, saturation: v } }))} />
                  <SliderRow label="Texture" value={activeMask.adjustments.texture} min={-100} max={100} onChange={(v) => onUpdateMask(activeMask.id, (p) => ({ ...p, adjustments: { ...p.adjustments, texture: v } }))} />
                  <SliderRow label="Clarity" value={activeMask.adjustments.clarity} min={-100} max={100} onChange={(v) => onUpdateMask(activeMask.id, (p) => ({ ...p, adjustments: { ...p.adjustments, clarity: v } }))} />
                  <SliderRow label="Dehaze" value={activeMask.adjustments.dehaze} min={-100} max={100} onChange={(v) => onUpdateMask(activeMask.id, (p) => ({ ...p, adjustments: { ...p.adjustments, dehaze: v } }))} />
                  <SliderRow label="Sharpen" value={activeMask.adjustments.sharpen} min={0} max={100} onChange={(v) => onUpdateMask(activeMask.id, (p) => ({ ...p, adjustments: { ...p.adjustments, sharpen: v } }))} />
                </div>

                <div className="flex items-center gap-1 pt-1">
                  <input
                    type="text"
                    value={maskPresetName}
                    onChange={(e) => setMaskPresetName(e.target.value)}
                    placeholder="Save mask preset..."
                    className="flex-1 min-w-0 bg-[#0e0e10] border border-[#27272d] rounded px-2 py-1 text-[10.5px] text-white placeholder:text-[#666670] focus:outline-none focus:border-[#e85d2a]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (!maskPresetName.trim()) return;
                      onSaveMaskPreset(maskPresetName.trim(), activeMask);
                      setMaskPresetName('');
                    }}
                    className="px-2 py-1 text-[10px] bg-[#1f1f24] hover:bg-[#2a2a31] text-white border border-[#2f2f37] rounded"
                  >
                    Save
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'presets' && (
          <div className="p-3 space-y-3">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={presetName}
                onChange={(e) => setPresetName(e.target.value)}
                placeholder="New preset name..."
                className="flex-1 min-w-0 bg-[#0e0e10] border border-[#27272d] rounded px-2 py-1.5 text-[11px] text-white placeholder:text-[#666670] focus:outline-none focus:border-[#e85d2a]"
              />
              <button
                type="button"
                onClick={() => {
                  if (!presetName.trim()) return;
                  onSaveUserPreset(presetName.trim());
                  setPresetName('');
                }}
                className="px-2.5 py-1.5 text-[11px] font-medium bg-[#e85d2a] hover:bg-[#f26c3a] text-white rounded flex items-center gap-1 whitespace-nowrap"
              >
                <Bookmark className="w-3 h-3" />
                <span>Save</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onExportPresetsBundle}
                className="flex-1 py-1.5 text-[10.5px] bg-[#1a1a1e] hover:bg-[#25252b] border border-[#27272d] rounded text-[#e4e4e7] flex items-center justify-center gap-1"
              >
                <Download className="w-3 h-3" />
                <span>Export JSON</span>
              </button>
              <button
                type="button"
                onClick={() => bundleInputRef.current?.click()}
                className="flex-1 py-1.5 text-[10.5px] bg-[#1a1a1e] hover:bg-[#25252b] border border-[#27272d] rounded text-[#e4e4e7] flex items-center justify-center gap-1"
              >
                <Upload className="w-3 h-3" />
                <span>Import JSON</span>
              </button>
              <input
                ref={bundleInputRef}
                type="file"
                accept=".json"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) onImportPresetsBundle(f);
                  e.target.value = '';
                }}
              />
            </div>

            <div className="space-y-1 pt-1">
              <span className="text-[10.5px] font-medium text-[#a1a1aa]">User Presets ({userPresets.length})</span>
              {userPresets.length === 0 ? (
                <p className="text-[11px] text-[#71717a] py-2">
                  Dial in a look and save it here for instant one-click stamping or JSON sharing.
                </p>
              ) : (
                userPresets.map((up) => (
                  <div
                    key={up.id}
                    className="flex items-center justify-between gap-2 px-2.5 py-2 rounded bg-[#19191d] border border-[#26262c] hover:border-[#3e3e47] transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onApplyUserPreset(up)}
                      className="text-[11.5px] text-[#f4f4f6] text-left truncate flex-1 hover:text-[#e85d2a]"
                    >
                      {up.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteUserPreset(up.id)}
                      className="p-0.5 text-[#71717a] hover:text-[#ef4444]"
                      title="Delete preset"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {tab === 'info' && (
          <div className="p-3 space-y-4 text-[11px]">
            <div className="space-y-1.5">
              <h3 className="font-semibold text-[#f4f4f6]">EXIF Metadata</h3>
              <dl className="divide-y divide-[#222227]">
                {[
                  ['File', photo.filename],
                  ['Format', `${photo.exif.format} (${photo.isRaw ? 'RAW' : 'Raster'})`],
                  ['Camera', photo.exif.camera],
                  ['Lens', photo.exif.lens],
                  ['Exposure', `${photo.exif.shutterSpeed} at ${photo.exif.aperture} · ISO ${photo.exif.iso}`],
                  ['Dimensions', photo.exif.dimensions],
                  ['File Size', photo.exif.fileSize],
                  ['Captured', photo.exif.capturedAt],
                  ['Color Space', photo.exif.colorSpace],
                ].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2 py-1">
                    <dt className="text-[#8e8e98]">{k}</dt>
                    <dd className="text-[#e4e4e7] font-mono tabular-nums text-right truncate">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>

            {photo.cv && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-semibold text-[#f4f4f6]">Culling Criteria Breakdown</h3>
                  <button
                    type="button"
                    onClick={onOpenCullCriteria}
                    className="text-[10.5px] text-[#e85d2a] hover:text-[#f26c3a]"
                  >
                    Edit Rules
                  </button>
                </div>
                {(() => {
                  const res = evaluatePhotoCullCV(photo, allPhotos, cullCriteria);
                  return (
                    <div className="rounded bg-[#111113] border border-[#232329] p-2 space-y-1.5">
                      <div className="flex items-center justify-between text-[11px] pb-1 border-b border-[#222227]">
                        <span className="text-[#a1a1aa]">
                          Total Score (Pick ≥ {cullCriteria.pickScoreMin} · Reject &lt; {cullCriteria.rejectScoreMax})
                        </span>
                        <span
                          className={`font-mono tabular-nums font-semibold ${
                            res.flag === 'pick'
                              ? 'text-[#22c55e]'
                              : res.flag === 'reject'
                                ? 'text-[#ef4444]'
                                : 'text-[#e4e4e7]'
                          }`}
                        >
                          {res.breakdown.score}
                        </span>
                      </div>
                      <dl className="divide-y divide-[#1e1e24]">
                        {res.breakdown.lines.map((line) => (
                          <div key={line.label} className="flex items-center justify-between gap-2 py-1">
                            <dt className="text-[#a1a1aa] truncate">{line.label}</dt>
                            <dd className="flex items-center gap-1.5 font-mono tabular-nums shrink-0">
                              <span
                                className={
                                  line.status === 'fail'
                                    ? 'text-[#ef4444]'
                                    : line.status === 'warn'
                                      ? 'text-[#eab308]'
                                      : line.status === 'pass'
                                        ? 'text-[#22c55e]'
                                        : 'text-[#8e8e98]'
                                }
                              >
                                {line.measured}
                              </span>
                              {line.delta !== 0 && (
                                <span className="text-[10px] text-[#8e8e98]">
                                  {line.delta > 0 ? `+${line.delta}` : line.delta}
                                </span>
                              )}
                            </dd>
                          </div>
                        ))}
                      </dl>
                    </div>
                  );
                })()}
              </div>
            )}

            {photo.cv && (
              <div className="space-y-1.5">
                <h3 className="font-semibold text-[#f4f4f6]">On-Device CV Telemetry</h3>
                <dl className="divide-y divide-[#222227]">
                  {[
                    ['Scene', photo.cv.sceneTags.join(' · ') || photo.cv.sceneType],
                    ['Sharpness', `${photo.cv.sharpness} / 100`],
                    ['Motion Blur', `${photo.cv.motionBlur} / 100`],
                    ['Dynamic Range', `${photo.cv.dynamicRange} EV`],
                    ['Avg Luma', photo.cv.avgLuma.toFixed(3)],
                    ['WB Diagnosis', photo.cv.wb.summary],
                    ['WB Confidence', `${Math.round(photo.cv.wb.confidence * 100)}%`],
                    ['Face Detected', photo.cv.face.detected ? `${photo.cv.face.condition} (${photo.cv.face.skinCategory}, ${photo.cv.face.itaDeg}°)` : 'None'],
                    ['Dark Objects', photo.cv.darkObjects.detected ? `${photo.cv.darkObjects.clusterCount} clusters · haze ${Math.round(photo.cv.darkObjects.hazeRisk * 100)}%` : 'None'],
                    ['Burst Hash', photo.cv.dHash.slice(0, 12)],
                  ].map(([k, v]) => (
                    <div key={k} className="flex justify-between gap-2 py-1">
                      <dt className="text-[#8e8e98] shrink-0">{k}</dt>
                      <dd className="text-[#e4e4e7] font-mono tabular-nums text-right truncate">{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </div>
        )}
      </div>
    </aside>
  );
};
