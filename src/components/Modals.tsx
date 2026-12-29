import React, { useEffect, useState } from 'react';
import {
  X,
  RefreshCw,
  Download,
  Copy,
  CheckCircle2,
  AlertCircle,
  Play,
  Square,
  FolderOpen,
  RotateCcw,
  ScanEye,
} from 'lucide-react';
import {
  CopySectionKey,
  CopySelectionState,
  CullCriteria,
  LLMConfig,
  LLMProvider,
} from '../engine/types';
import { COPY_PRESETS } from '../engine/toneMath';
import { DEFAULT_CULL_CRITERIA } from '../engine/catalogDb';
import { testLocalLLMConnection } from '../engine/localLlm';
import { ExportProgress, ExportSettings } from '../engine/exportPool';
import {
  getBackendStatus,
  NativeAiBackendStatus,
  openLocalFolder,
  RECOMMENDED_GGUF_MODELS,
  startBuiltInBackend,
  stopBuiltInBackend,
} from '../engine/localBackend';

/* ---------- 1. Local LLM Settings Drawer ---------- */

interface LLMSettingsDrawerProps {
  open: boolean;
  config: LLMConfig;
  status: 'unknown' | 'online' | 'offline';
  onClose: () => void;
  onSave: (cfg: LLMConfig, status: 'unknown' | 'online' | 'offline') => void;
}

export const LLMSettingsDrawer: React.FC<LLMSettingsDrawerProps> = ({
  open,
  config,
  status,
  onClose,
  onSave,
}) => {
  const [draft, setDraft] = useState<LLMConfig>(config);
  const [testing, setTesting] = useState(false);
  const [testMsg, setTestMsg] = useState<string | null>(null);
  const [models, setModels] = useState<string[]>([]);
  const [localStatus, setLocalStatus] = useState<'unknown' | 'online' | 'offline'>(status);
  const [backendStatus, setBackendStatus] = useState<NativeAiBackendStatus | null>(null);
  const [selectedGguf, setSelectedGguf] = useState(RECOMMENDED_GGUF_MODELS[0].filename);
  const [gpuLayers, setGpuLayers] = useState(99);
  const [backendMsg, setBackendMsg] = useState<string | null>(null);
  const [backendBusy, setBackendBusy] = useState(false);

  useEffect(() => {
    if (open) {
      getBackendStatus().then((st) => {
        setBackendStatus(st);
        if (st.availableModels.length > 0) setSelectedGguf(st.availableModels[0]);
      });
    }
  }, [open]);

  if (!open) return null;

  const setProvider = (provider: LLMProvider) => {
    const endpoint =
      provider === 'ollama'
        ? 'http://localhost:11434'
        : provider === 'lmstudio'
          ? 'http://localhost:1234'
          : draft.endpoint;
    setDraft({ ...draft, provider, endpoint });
  };

  const handleStartBuiltIn = async () => {
    setBackendBusy(true);
    setBackendMsg(null);
    try {
      const next = await startBuiltInBackend(selectedGguf, gpuLayers, 8192);
      setBackendStatus(next);
      setDraft((d) => ({
        ...d,
        provider: 'openai-compat',
        endpoint: next.endpoint,
        visionModel: selectedGguf,
        textModel: selectedGguf,
      }));
      setLocalStatus('online');
      setBackendMsg(`Running built-in backend on ${next.endpoint} (-ngl ${gpuLayers}).`);
    } catch (err) {
      const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : String(err);
      setBackendMsg(msg || 'Unable to start built-in backend.');
    } finally {
      setBackendBusy(false);
    }
  };

  const handleStopBuiltIn = async () => {
    setBackendBusy(true);
    try {
      const next = await stopBuiltInBackend();
      setBackendStatus(next);
      setBackendMsg('Built-in AI backend stopped.');
    } catch (err) {
      const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : String(err);
      setBackendMsg(msg);
    } finally {
      setBackendBusy(false);
    }
  };

  const handleOpenFolder = async (folderPath: string) => {
    try {
      await openLocalFolder(folderPath);
    } catch (err) {
      const msg = typeof err === 'string' ? err : err instanceof Error ? err.message : String(err);
      setBackendMsg(msg);
    }
  };

  const handleCopySetupCommand = () => {
    const modelsDir = backendStatus?.modelsDir || '%LOCALAPPDATA%\\KuroRoom\\models';
    const binDir = backendStatus?.expectedBinaryDir || '%LOCALAPPDATA%\\KuroRoom\\bin';
    const ps = `# 1) Create folders\nNew-Item -ItemType Directory -Force "${modelsDir}" | Out-Null\nNew-Item -ItemType Directory -Force "${binDir}" | Out-Null\n# 2) Place CUDA llama-server.exe into:\n#    ${binDir}\\llama-server.exe\n#    (from https://github.com/ggml-org/llama.cpp/releases -> llama-*-bin-win-cuda-12.4-x64.zip)\n# 3) Place a .gguf model into:\n#    ${modelsDir}\\${selectedGguf}`;
    navigator.clipboard?.writeText(ps).catch(() => {});
    setBackendMsg('Copied PowerShell setup checklist to clipboard.');
  };

  const handleTest = async () => {
    setTesting(true);
    setTestMsg(null);
    const res = await testLocalLLMConnection(draft);
    setTesting(false);
    setTestMsg(res.message);
    setModels(res.models);
    const nextStatus = res.ok ? 'online' : 'offline';
    setLocalStatus(nextStatus);
    if (res.models.length > 0) {
      const vision = res.models.find((m) => /vl|vision|llava|gemma3|pixtral|minicpm/i.test(m)) || res.models[0];
      setDraft((d) => ({ ...d, visionModel: vision, textModel: res.models[0] }));
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/65 flex justify-end">
      <div className="w-full max-w-[420px] bg-[#141416] border-l border-[#2a2a31] h-full flex flex-col">
        <div className="px-4 py-3 border-b border-[#242429] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Local AI Engine</h2>
          <button type="button" onClick={onClose} className="p-1 text-[#8e8e98] hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
          {/* Built-In App Backend (Self-Hosted CUDA / llama-server inside Windows Tauri .exe) */}
          <div className="p-3 rounded bg-[#18181c] border border-[#2a2a32] space-y-2.5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">Built-In App Backend</span>
              <span className="font-mono tabular-nums text-[10.5px] text-[#8e8e98]">
                {backendStatus?.isDesktop ? 'Desktop Native' : 'Browser Preview'}
              </span>
            </div>
            <p className="text-[11px] text-[#a1a1aa] leading-snug">
              Runs GGUF vision models directly inside Kuro Room on port <span className="font-mono text-[#e4e4e7]">18432</span> with full GPU offload — no Ollama or LM Studio install needed.
            </p>
            {backendStatus && (
              <div className="text-[10.5px] font-mono tabular-nums text-[#8e8e98] flex flex-wrap gap-x-2 gap-y-0.5">
                <span>{backendStatus.cpuThreads} CPU threads</span>
                <span aria-hidden="true">·</span>
                <span>WebGPU {backendStatus.webGpuAvailable ? 'detected' : 'unavailable'}</span>
                <span aria-hidden="true">·</span>
                <span>{backendStatus.running ? 'Running' : 'Stopped'}</span>
              </div>
            )}
            <div className="space-y-1">
              <label className="block text-[10.5px] text-[#b4b4bc]">Model (.gguf in {backendStatus?.modelsDir || 'models/'})</label>
              <select
                value={selectedGguf}
                onChange={(e) => setSelectedGguf(e.target.value)}
                className="w-full bg-[#0d0d0f] border border-[#2a2a31] rounded px-2 py-1.5 font-mono text-[10.5px] text-white"
              >
                {(backendStatus?.availableModels.length
                  ? backendStatus.availableModels.map((f) => ({ filename: f, name: f, vramHint: 'Local file' }))
                  : RECOMMENDED_GGUF_MODELS
                ).map((m) => (
                  <option key={m.filename} value={m.filename}>
                    {m.name} — {m.vramHint}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-0.5">
              <div className="flex justify-between text-[10.5px] text-[#b4b4bc]">
                <span>GPU Offload Layers (-ngl)</span>
                <span className="font-mono tabular-nums text-[#8e8e98]">{gpuLayers}</span>
              </div>
              <input
                type="range"
                className="kuro-slider"
                min={0}
                max={99}
                value={gpuLayers}
                onChange={(e) => setGpuLayers(parseInt(e.target.value, 10))}
              />
            </div>
            <div className="flex items-center gap-2">
              {backendStatus?.running ? (
                <button
                  type="button"
                  disabled={backendBusy}
                  onClick={handleStopBuiltIn}
                  className="px-3 py-1.5 bg-[#2a2a31] hover:bg-[#3a3a43] text-white rounded flex items-center gap-1.5 font-medium"
                >
                  <Square className="w-3 h-3" />
                  <span>Stop Backend</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={backendBusy}
                  onClick={handleStartBuiltIn}
                  className="px-3 py-1.5 bg-[#e85d2a] hover:bg-[#f26c3a] text-white rounded flex items-center gap-1.5 font-medium disabled:opacity-50"
                >
                  <Play className="w-3 h-3" />
                  <span>Start Built-In Backend</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setDraft((d) => ({
                    ...d,
                    provider: 'openai-compat',
                    endpoint: 'http://127.0.0.1:18432',
                  }));
                }}
                className="px-2.5 py-1.5 text-[10.5px] border border-[#2f2f37] text-[#d4d4d8] hover:text-white rounded"
              >
                Use Port 18432
              </button>
            </div>
            {backendStatus && (
              <div className="space-y-1.5 pt-1 border-t border-[#26262e]">
                <div className="flex items-center justify-between text-[10.5px]">
                  <span className="text-[#a1a1aa]">llama-server.exe</span>
                  <span className={backendStatus.serverBinaryFound ? 'text-[#22c55e] font-medium' : 'text-[#e85d2a] font-medium'}>
                    {backendStatus.serverBinaryFound ? 'Found' : 'Missing'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[10.5px]">
                  <span className="text-[#a1a1aa]">Local .gguf models</span>
                  <span className={backendStatus.availableModels.length > 0 ? 'text-[#22c55e] font-medium font-mono tabular-nums' : 'text-[#e85d2a] font-medium'}>
                    {backendStatus.availableModels.length > 0
                      ? `${backendStatus.availableModels.length} found`
                      : 'None in folder'}
                  </span>
                </div>
                {(!backendStatus.serverBinaryFound || backendStatus.availableModels.length === 0) && (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {backendStatus.isDesktop && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleOpenFolder(backendStatus.modelsDir)}
                          className="px-2 py-1 text-[10px] bg-[#1f1f24] hover:bg-[#2a2a31] border border-[#2f2f37] rounded text-[#e4e4e7] flex items-center gap-1"
                        >
                          <FolderOpen className="w-3 h-3" />
                          <span>Models Folder</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleOpenFolder(backendStatus.expectedBinaryDir)}
                          className="px-2 py-1 text-[10px] bg-[#1f1f24] hover:bg-[#2a2a31] border border-[#2f2f37] rounded text-[#e4e4e7] flex items-center gap-1"
                        >
                          <FolderOpen className="w-3 h-3" />
                          <span>Bin Folder</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={handleCopySetupCommand}
                      className="px-2 py-1 text-[10px] bg-[#1f1f24] hover:bg-[#2a2a31] border border-[#2f2f37] rounded text-[#e4e4e7] flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy Setup Steps</span>
                    </button>
                  </div>
                )}
              </div>
            )}
            {backendMsg && (
              <p className="text-[10.5px] text-[#e85d2a] leading-snug break-words">{backendMsg}</p>
            )}
          </div>

          <div className="border-t border-[#242429] pt-3 space-y-1.5">
            <span className="block text-[#d4d4d8] font-medium">Or Connect External Local Server</span>
            <div className="grid grid-cols-3 gap-1.5">
              {([
                ['ollama', 'Ollama'],
                ['lmstudio', 'LM Studio'],
                ['openai-compat', 'Custom'],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setProvider(id)}
                  className={`py-2 rounded border transition-colors ${
                    draft.provider === id
                      ? 'bg-[#e85d2a]/16 border-[#e85d2a] text-white font-medium'
                      : 'bg-[#1a1a1e] border-[#292930] text-[#a1a1aa] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <label className="block text-[#d4d4d8] font-medium">Endpoint URL</label>
            <input
              type="text"
              value={draft.endpoint}
              onChange={(e) => setDraft({ ...draft, endpoint: e.target.value })}
              className="w-full bg-[#0d0d0f] border border-[#2a2a31] rounded px-2.5 py-2 font-mono text-[11px] text-white focus:outline-none focus:border-[#e85d2a]"
              placeholder="http://localhost:11434"
            />
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTest}
              disabled={testing}
              className="px-3 py-2 bg-[#1f1f24] hover:bg-[#2a2a31] border border-[#32323a] rounded text-white font-medium flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testing ? 'animate-spin' : ''}`} />
              <span>Test &amp; Fetch Models</span>
            </button>
          </div>

          {testMsg && (
            <div className="flex items-start gap-2 p-2.5 rounded bg-[#1a1a1e] border border-[#2a2a31] text-[11px]">
              {localStatus === 'online' ? (
                <CheckCircle2 className="w-4 h-4 text-[#22c55e] shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-[#e85d2a] shrink-0 mt-0.5" />
              )}
              <span className="text-[#d4d4d8] leading-snug">{testMsg}</span>
            </div>
          )}

          <div className="space-y-1">
            <label className="block text-[#d4d4d8] font-medium">Vision Model</label>
            {models.length > 0 ? (
              <select
                value={draft.visionModel}
                onChange={(e) => setDraft({ ...draft, visionModel: e.target.value })}
                className="w-full bg-[#0d0d0f] border border-[#2a2a31] rounded px-2.5 py-2 font-mono text-[11px] text-white"
              >
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={draft.visionModel}
                onChange={(e) => setDraft({ ...draft, visionModel: e.target.value })}
                className="w-full bg-[#0d0d0f] border border-[#2a2a31] rounded px-2.5 py-2 font-mono text-[11px] text-white"
                placeholder="qwen2.5-vl:7b"
              />
            )}
          </div>

          <div className="space-y-1">
            <label className="block text-[#d4d4d8] font-medium">Text Model</label>
            {models.length > 0 ? (
              <select
                value={draft.textModel}
                onChange={(e) => setDraft({ ...draft, textModel: e.target.value })}
                className="w-full bg-[#0d0d0f] border border-[#2a2a31] rounded px-2.5 py-2 font-mono text-[11px] text-white"
              >
                {models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                value={draft.textModel}
                onChange={(e) => setDraft({ ...draft, textModel: e.target.value })}
                className="w-full bg-[#0d0d0f] border border-[#2a2a31] rounded px-2.5 py-2 font-mono text-[11px] text-white"
                placeholder="gemma3:4b"
              />
            )}
          </div>

          <label className="flex items-center justify-between py-1 cursor-pointer">
            <span className="text-[#d4d4d8]">Send resized preview image (512px)</span>
            <input
              type="checkbox"
              checked={draft.sendPreviewImage}
              onChange={(e) => setDraft({ ...draft, sendPreviewImage: e.target.checked })}
              className="accent-[#e85d2a]"
            />
          </label>

          <div className="space-y-1">
            <div className="flex justify-between text-[#d4d4d8]">
              <span>Temperature</span>
              <span className="font-mono tabular-nums text-[#8e8e98]">{draft.temperature.toFixed(2)}</span>
            </div>
            <input
              type="range"
              className="kuro-slider"
              min={0}
              max={1}
              step={0.05}
              value={draft.temperature}
              onChange={(e) => setDraft({ ...draft, temperature: parseFloat(e.target.value) })}
            />
          </div>
        </div>

        <div className="p-4 border-t border-[#242429] flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 text-xs text-[#a1a1aa] hover:text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onSave(draft, localStatus);
              onClose();
            }}
            className="px-4 py-1.5 text-xs font-medium bg-[#e85d2a] hover:bg-[#f26c3a] text-white rounded"
          >
            Save Settings
          </button>
        </div>
      </div>
    </div>
  );
};

/* ---------- 2. Selective Copy Modal (Exact 11 Checkboxes) ---------- */

const COPY_ITEMS: Array<{ key: CopySectionKey; label: string; desc: string }> = [
  { key: 'filmLut', label: 'Film & LUT', desc: 'Profile simulation, strength & .cube LUT' },
  { key: 'exposure', label: 'Exposure', desc: 'EV compensation' },
  { key: 'tone', label: 'Tone', desc: 'Contrast, Highlights, Shadows, Whites, Blacks' },
  { key: 'toneCurve', label: 'Tone curve', desc: 'Master RGB + R / G / B spline nodes' },
  { key: 'whiteBalance', label: 'White balance', desc: 'Kelvin temperature, warmth & tint' },
  { key: 'color', label: 'Color', desc: 'Vibrance, Saturation, B&W, 8-band HSL, Grading' },
  { key: 'effects', label: 'Effects', desc: 'Texture, Clarity, Dehaze, Grain, Halation, Bokeh, Vignette' },
  { key: 'detail', label: 'Detail', desc: 'Sharpening, Luma & Color noise reduction' },
  { key: 'optics', label: 'Optics', desc: 'Lens distortion & chromatic aberration' },
  { key: 'crop', label: 'Crop & rotate', desc: 'Aspect ratio, straighten, rotate 90°, flip' },
  { key: 'masks', label: 'Masks', desc: 'Clones active mask layers and rasters' },
];

interface SelectiveCopyModalProps {
  open: boolean;
  selection: CopySelectionState;
  sourceFilename: string;
  onClose: () => void;
  onConfirmCopy: (sel: CopySelectionState) => void;
}

export const SelectiveCopyModal: React.FC<SelectiveCopyModalProps> = ({
  open,
  selection,
  sourceFilename,
  onClose,
  onConfirmCopy,
}) => {
  const [draft, setDraft] = useState<CopySelectionState>(selection);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-[460px] bg-[#141416] border border-[#2a2a31] rounded-md flex flex-col max-h-[90vh]">
        <div className="px-4 py-3 border-b border-[#242429] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">Copy Edit Settings</h2>
            <p className="text-[11px] text-[#8e8e98]">From {sourceFilename} · preference saved locally</p>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-[#8e8e98] hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-2.5 border-b border-[#222227] flex items-center gap-1.5 flex-wrap">
          {([
            ['all', 'All'],
            ['look', 'Look'],
            ['tone', 'Tone'],
            ['wb', 'WB only'],
            ['none', 'None'],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setDraft({ ...COPY_PRESETS[key] })}
              className="px-2.5 py-1 text-[11px] bg-[#1e1e23] hover:bg-[#2a2a31] border border-[#2e2e36] rounded text-[#e4e4e7]"
            >
              {label}
            </button>
          ))}
        </div>

        <div className="p-4 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-2">
          {COPY_ITEMS.map((item) => (
            <label
              key={item.key}
              className={`flex items-start gap-2.5 p-2 rounded border cursor-pointer transition-colors ${
                draft[item.key]
                  ? 'bg-[#1b1b20] border-[#e85d2a]/70'
                  : 'bg-[#121214] border-[#242429] hover:border-[#36363e]'
              }`}
            >
              <input
                type="checkbox"
                checked={draft[item.key]}
                onChange={(e) => setDraft({ ...draft, [item.key]: e.target.checked })}
                className="mt-0.5 accent-[#e85d2a]"
              />
              <div className="min-w-0">
                <span className="block text-[11.5px] font-medium text-white">{item.label}</span>
                <span className="block text-[10px] text-[#8e8e98] leading-snug">{item.desc}</span>
              </div>
            </label>
          ))}
        </div>

        <div className="px-4 py-3 border-t border-[#242429] flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="px-3 py-1.5 text-xs text-[#a1a1aa] hover:text-white">
            Cancel
          </button>
          <button
            type="button"
            onClick={() => onConfirmCopy(draft)}
            className="px-4 py-1.5 text-xs font-medium bg-[#e85d2a] hover:bg-[#f26c3a] text-white rounded flex items-center gap-1.5"
          >
            <Copy className="w-3.5 h-3.5" />
            <span>Copy Selected</span>
          </button>
        </div>
      </div>
    </div>
  );
};

/* ---------- 3. Multi-Threaded Export Modal ---------- */

interface ExportModalProps {
  open: boolean;
  counts: { single: number; selected: number; all: number; picked: number };
  exporting: boolean;
  progress: ExportProgress | null;
  onClose: () => void;
  onStartExport: (settings: ExportSettings) => void;
  onCancelExport: () => void;
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  counts,
  exporting,
  progress,
  onClose,
  onStartExport,
  onCancelExport,
}) => {
  const maxThreads = Math.max(1, Math.min(16, navigator.hardwareConcurrency || 4));
  const [settings, setSettings] = useState<ExportSettings>({
    scope: counts.selected > 0 ? 'selected' : 'single',
    format: 'image/jpeg',
    quality: 0.92,
    resizePreset: 'original',
    rawMode: 'match-preview',
    threads: Math.min(4, maxThreads),
  });

  if (!open) return null;

  const pct = progress && progress.total > 0 ? Math.round((progress.completed / progress.total) * 100) : 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-[440px] bg-[#141416] border border-[#2a2a31] rounded-md flex flex-col">
        <div className="px-4 py-3 border-b border-[#242429] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">Export Photos</h2>
            <p className="text-[11px] text-[#8e8e98]">Multi-threaded linear-light CPU worker pool</p>
          </div>
          {!exporting && (
            <button type="button" onClick={onClose} className="p-1 text-[#8e8e98] hover:text-white">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="p-4 space-y-4 text-xs">
          <div className="space-y-1.5">
            <span className="block text-[#d4d4d8] font-medium">Export Scope</span>
            <div className="grid grid-cols-4 gap-1.5">
              {([
                ['single', `Current (${counts.single})`],
                ['selected', `Selected (${counts.selected})`],
                ['picked', `Picked (${counts.picked})`],
                ['all', `All (${counts.all})`],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  disabled={exporting || counts[id] === 0}
                  onClick={() => setSettings({ ...settings, scope: id })}
                  className={`py-1.5 px-1 text-[10.5px] rounded border disabled:opacity-35 transition-colors ${
                    settings.scope === id
                      ? 'bg-[#e85d2a]/16 border-[#e85d2a] text-white font-medium'
                      : 'bg-[#1a1a1e] border-[#292930] text-[#a1a1aa] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-[#d4d4d8] font-medium">Format</label>
              <select
                disabled={exporting}
                value={settings.format}
                onChange={(e) => setSettings({ ...settings, format: e.target.value as ExportSettings['format'] })}
                className="w-full bg-[#0d0d0f] border border-[#2a2a31] rounded px-2 py-1.5 text-white"
              >
                <option value="image/jpeg">JPEG</option>
                <option value="image/png">PNG (Lossless)</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="block text-[#d4d4d8] font-medium">Resize</label>
              <select
                disabled={exporting}
                value={settings.resizePreset}
                onChange={(e) => setSettings({ ...settings, resizePreset: e.target.value as ExportSettings['resizePreset'] })}
                className="w-full bg-[#0d0d0f] border border-[#2a2a31] rounded px-2 py-1.5 text-white"
              >
                <option value="original">Original Size</option>
                <option value="4k">4K (3840px)</option>
                <option value="2048">Web High (2048px)</option>
                <option value="1080">Compact (1080px)</option>
              </select>
            </div>
          </div>

          {settings.format === 'image/jpeg' && (
            <div className="space-y-1">
              <div className="flex justify-between text-[#d4d4d8]">
                <span>JPEG Quality</span>
                <span className="font-mono tabular-nums text-[#8e8e98]">{Math.round(settings.quality * 100)}%</span>
              </div>
              <input
                type="range"
                className="kuro-slider"
                disabled={exporting}
                min={0.5}
                max={1}
                step={0.01}
                value={settings.quality}
                onChange={(e) => setSettings({ ...settings, quality: parseFloat(e.target.value) })}
              />
            </div>
          )}

          <div className="space-y-1">
            <span className="block text-[#d4d4d8] font-medium">RAW Rendering Mode</span>
            <div className="grid grid-cols-2 gap-1.5">
              {([
                ['match-preview', 'Match Preview Tone'],
                ['full-sensor', 'Full-Sensor Linear'],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  disabled={exporting}
                  onClick={() => setSettings({ ...settings, rawMode: id })}
                  className={`py-1.5 text-[11px] rounded border transition-colors ${
                    settings.rawMode === id
                      ? 'bg-[#2a2a31] border-[#e85d2a] text-white'
                      : 'bg-[#1a1a1e] border-[#292930] text-[#a1a1aa] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <div className="flex justify-between text-[#d4d4d8]">
              <span>CPU Worker Threads</span>
              <span className="font-mono tabular-nums text-[#8e8e98]">
                {settings.threads} / {maxThreads} cores
              </span>
            </div>
            <input
              type="range"
              className="kuro-slider"
              disabled={exporting}
              min={1}
              max={maxThreads}
              step={1}
              value={settings.threads}
              onChange={(e) => setSettings({ ...settings, threads: parseInt(e.target.value, 10) })}
            />
          </div>

          {exporting && progress && (
            <div className="space-y-1.5 pt-1">
              <div className="flex justify-between text-[11px] text-[#d4d4d8] font-mono tabular-nums">
                <span className="truncate">{progress.currentFilename}</span>
                <span>{pct}%</span>
              </div>
              <div className="h-1.5 bg-[#232328] rounded overflow-hidden">
                <div
                  className="h-full bg-[#e85d2a] transition-all duration-150"
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-[#242429] flex items-center justify-end gap-2">
          {exporting ? (
            <button
              type="button"
              onClick={onCancelExport}
              className="px-4 py-1.5 text-xs font-medium bg-[#2a2a31] hover:bg-[#3a3a43] text-white rounded"
            >
              Cancel Export
            </button>
          ) : (
            <>
              <button type="button" onClick={onClose} className="px-3 py-1.5 text-xs text-[#a1a1aa] hover:text-white">
                Cancel
              </button>
              <button
                type="button"
                disabled={counts[settings.scope] === 0}
                onClick={() => onStartExport(settings)}
                className="px-4 py-1.5 text-xs font-medium bg-[#e85d2a] hover:bg-[#f26c3a] disabled:opacity-40 text-white rounded flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export {counts[settings.scope]}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};

/* ---------- 4. Editable AI Culling Criteria Modal ---------- */

interface CullCriteriaModalProps {
  open: boolean;
  criteria: CullCriteria;
  onClose: () => void;
  onSave: (criteria: CullCriteria, rerun: boolean) => void;
}

export const CullCriteriaModal: React.FC<CullCriteriaModalProps> = ({
  open,
  criteria,
  onClose,
  onSave,
}) => {
  const [draft, setDraft] = useState<CullCriteria>(criteria);

  useEffect(() => {
    if (open) setDraft(criteria);
  }, [open, criteria]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <div className="w-full max-w-[500px] bg-[#141416] border border-[#2a2a31] rounded-md flex flex-col max-h-[90vh]">
        <div className="px-4 py-3 border-b border-[#242429] flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-white">AI Culling Criteria</h2>
            <p className="text-[11px] text-[#8e8e98]">
              Rules used by both on-device CV scoring and the local Vision-LLM
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1 text-[#8e8e98] hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 overflow-y-auto space-y-4 text-xs">
          <div className="space-y-2">
            <div className="flex justify-between text-[#d4d4d8]">
              <span>Tack-sharp Pick bonus (≥)</span>
              <span className="font-mono tabular-nums text-[#22c55e]">{draft.sharpPickMin} / 100</span>
            </div>
            <input
              type="range"
              className="kuro-slider"
              min={30}
              max={90}
              value={draft.sharpPickMin}
              onChange={(e) => setDraft({ ...draft, sharpPickMin: parseInt(e.target.value, 10) })}
            />
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-[#d4d4d8]">
              <span>Soft / Blur penalty (&lt;)</span>
              <span className="font-mono tabular-nums text-[#ef4444]">{draft.sharpBlurMax} / 100</span>
            </div>
            <input
              type="range"
              className="kuro-slider"
              min={5}
              max={55}
              value={draft.sharpBlurMax}
              onChange={(e) => setDraft({ ...draft, sharpBlurMax: parseInt(e.target.value, 10) })}
            />
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-[#d4d4d8]">
              <span>Max motion blur threshold</span>
              <span className="font-mono tabular-nums text-[#a1a1aa]">{draft.maxMotionBlur} / 100</span>
            </div>
            <input
              type="range"
              className="kuro-slider"
              min={20}
              max={95}
              value={draft.maxMotionBlur}
              onChange={(e) => setDraft({ ...draft, maxMotionBlur: parseInt(e.target.value, 10) })}
            />
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-[#d4d4d8]">
              <span>Max highlight clip allowed</span>
              <span className="font-mono tabular-nums text-[#a1a1aa]">{draft.maxHighlightClipPct}%</span>
            </div>
            <input
              type="range"
              className="kuro-slider"
              min={2}
              max={40}
              value={draft.maxHighlightClipPct}
              onChange={(e) => setDraft({ ...draft, maxHighlightClipPct: parseInt(e.target.value, 10) })}
            />
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1 border-t border-[#222227]">
            <div className="space-y-1.5">
              <div className="flex justify-between text-[#d4d4d8]">
                <span>Pick score (≥)</span>
                <span className="font-mono tabular-nums text-[#22c55e]">{draft.pickScoreMin}</span>
              </div>
              <input
                type="range"
                className="kuro-slider"
                min={45}
                max={90}
                value={draft.pickScoreMin}
                onChange={(e) => setDraft({ ...draft, pickScoreMin: parseInt(e.target.value, 10) })}
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex justify-between text-[#d4d4d8]">
                <span>Reject score (&lt;)</span>
                <span className="font-mono tabular-nums text-[#ef4444]">{draft.rejectScoreMax}</span>
              </div>
              <input
                type="range"
                className="kuro-slider"
                min={10}
                max={55}
                value={draft.rejectScoreMax}
                onChange={(e) => setDraft({ ...draft, rejectScoreMax: parseInt(e.target.value, 10) })}
              />
            </div>
          </div>

          <div className="space-y-2 pt-1 border-t border-[#222227]">
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-[#d4d4d8]">Check eyes open on portraits</span>
              <input
                type="checkbox"
                checked={draft.checkEyesOpen}
                onChange={(e) => setDraft({ ...draft, checkEyesOpen: e.target.checked })}
                className="accent-[#e85d2a]"
              />
            </label>
            {draft.checkEyesOpen && (
              <div className="pl-2 space-y-1">
                <div className="flex justify-between text-[11px] text-[#a1a1aa]">
                  <span>Min eye-open ratio</span>
                  <span className="font-mono tabular-nums">{Math.round(draft.eyeOpenMin * 100)}%</span>
                </div>
                <input
                  type="range"
                  className="kuro-slider"
                  min={0.35}
                  max={0.9}
                  step={0.05}
                  value={draft.eyeOpenMin}
                  onChange={(e) => setDraft({ ...draft, eyeOpenMin: parseFloat(e.target.value) })}
                />
              </div>
            )}
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-[#d4d4d8]">Penalize overblown face highlights</span>
              <input
                type="checkbox"
                checked={draft.rejectOverblownFaces}
                onChange={(e) => setDraft({ ...draft, rejectOverblownFaces: e.target.checked })}
                className="accent-[#e85d2a]"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-[#d4d4d8]">Flag white balance casts (yellow label)</span>
              <input
                type="checkbox"
                checked={draft.flagWhiteBalanceCast}
                onChange={(e) => setDraft({ ...draft, flagWhiteBalanceCast: e.target.checked })}
                className="accent-[#e85d2a]"
              />
            </label>
            <label className="flex items-center justify-between cursor-pointer">
              <span className="text-[#d4d4d8]">Boost sharpest frame in burst sequences</span>
              <input
                type="checkbox"
                checked={draft.burstPreferSharpest}
                onChange={(e) => setDraft({ ...draft, burstPreferSharpest: e.target.checked })}
                className="accent-[#e85d2a]"
              />
            </label>
          </div>

          <div className="space-y-1.5 pt-1 border-t border-[#222227]">
            <label className="block text-[#d4d4d8] font-medium">Custom Vision-LLM Rubric</label>
            <textarea
              rows={2}
              value={draft.customRubric}
              onChange={(e) => setDraft({ ...draft, customRubric: e.target.value })}
              className="w-full bg-[#0d0d0f] border border-[#2a2a31] rounded px-2.5 py-2 text-[11px] text-white focus:outline-none focus:border-[#e85d2a]"
              placeholder="e.g., Favor candid smiles and clean backgrounds..."
            />
          </div>
        </div>

        <div className="px-4 py-3 border-t border-[#242429] flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setDraft({ ...DEFAULT_CULL_CRITERIA })}
            className="px-2.5 py-1.5 text-xs text-[#a1a1aa] hover:text-white flex items-center gap-1"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Defaults</span>
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onSave(draft, false);
                onClose();
              }}
              className="px-3 py-1.5 text-xs bg-[#222228] hover:bg-[#2d2d35] text-white rounded"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => {
                onSave(draft, true);
                onClose();
              }}
              className="px-3.5 py-1.5 text-xs font-medium bg-[#e85d2a] hover:bg-[#f26c3a] text-white rounded flex items-center gap-1.5"
            >
              <ScanEye className="w-3.5 h-3.5" />
              <span>Save &amp; Re-Cull</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
