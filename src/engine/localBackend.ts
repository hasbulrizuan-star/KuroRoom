/**
 * Unified Built-In AI Backend bridge.
 * - On Windows Tauri desktop (.exe): launches & manages Kuro Room's own embedded
 *   CUDA llama-server sidecar on 127.0.0.1:18432 (RTX 3070 Ti GPU offload, -ngl 99).
 * - In browser preview: exposes hardware detection (CPU cores + WebGPU adapter info)
 *   and seamlessly connects to Kuro Room's local backend or Ollama/LM Studio.
 */

export interface NativeAiBackendStatus {
  isDesktop: boolean;
  running: boolean;
  endpoint: string;
  activeModel: string | null;
  modelsDir: string;
  availableModels: string[];
  serverBinaryFound: boolean;
  serverBinaryPath: string | null;
  expectedBinaryDir: string;
  gpuLayers: number;
  cpuThreads: number;
  webGpuAvailable: boolean;
}

export const RECOMMENDED_GGUF_MODELS = [
  {
    id: 'qwen2.5-vl-7b-q4',
    name: 'Qwen2.5-VL 7B Instruct (Q4_K_M)',
    filename: 'Qwen2.5-VL-7B-Instruct-Q4_K_M.gguf',
    vramHint: '~5.2 GB VRAM · ideal for RTX 3070 Ti (8 GB)',
    vision: true,
  },
  {
    id: 'qwen2.5-vl-3b-q4',
    name: 'Qwen2.5-VL 3B Instruct (Q4_K_M)',
    filename: 'Qwen2.5-VL-3B-Instruct-Q4_K_M.gguf',
    vramHint: '~2.4 GB VRAM · ultra fast culling',
    vision: true,
  },
  {
    id: 'gemma3-4b-q4',
    name: 'Gemma 3 4B IT (Q4_K_M)',
    filename: 'gemma-3-4b-it-Q4_K_M.gguf',
    vramHint: '~3.1 GB VRAM · fast balanced editing',
    vision: true,
  },
];

type TauriInvoke = <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;

function getTauriInvoke(): TauriInvoke | null {
  const w = window as unknown as { __TAURI__?: { core?: { invoke?: TauriInvoke } }; __TAURI_INTERNALS__?: { invoke?: TauriInvoke } };
  if (w.__TAURI__?.core?.invoke) return w.__TAURI__.core.invoke;
  if (w.__TAURI_INTERNALS__?.invoke) return w.__TAURI_INTERNALS__.invoke;
  return null;
}

export function isTauriDesktop(): boolean {
  return getTauriInvoke() !== null;
}

export async function getBackendStatus(): Promise<NativeAiBackendStatus> {
  const cpuThreads = Math.max(1, navigator.hardwareConcurrency || 4);
  const webGpuAvailable = typeof navigator !== 'undefined' && 'gpu' in navigator;
  const invoke = getTauriInvoke();

  if (invoke) {
    try {
      const s = await invoke<{
        running: boolean;
        endpoint: string;
        active_model: string | null;
        models_dir: string;
        available_models: string[];
        server_binary_found: boolean;
        server_binary_path?: string | null;
        expected_binary_dir?: string;
        gpu_layers: number;
      }>('ai_backend_status');
      return {
        isDesktop: true,
        running: s.running,
        endpoint: s.endpoint,
        activeModel: s.active_model,
        modelsDir: s.models_dir,
        availableModels: s.available_models,
        serverBinaryFound: s.server_binary_found,
        serverBinaryPath: s.server_binary_path || null,
        expectedBinaryDir: s.expected_binary_dir || `${s.models_dir}\\..\\bin`,
        gpuLayers: s.gpu_layers,
        cpuThreads,
        webGpuAvailable,
      };
    } catch {
      // fall through
    }
  }

  return {
    isDesktop: false,
    running: false,
    endpoint: 'http://127.0.0.1:18432',
    activeModel: null,
    modelsDir: '%LOCALAPPDATA%\\KuroRoom\\models',
    availableModels: [],
    serverBinaryFound: false,
    serverBinaryPath: null,
    expectedBinaryDir: '%LOCALAPPDATA%\\KuroRoom\\bin',
    gpuLayers: 99,
    cpuThreads,
    webGpuAvailable,
  };
}

export async function openLocalFolder(path: string): Promise<void> {
  const invoke = getTauriInvoke();
  if (!invoke) {
    throw new Error('Open folder is available inside the native Windows desktop app.');
  }
  await invoke('open_local_folder', { path });
}

export async function startBuiltInBackend(
  modelFilename: string,
  gpuLayers = 99,
  ctxSize = 8192
): Promise<NativeAiBackendStatus> {
  const invoke = getTauriInvoke();
  if (!invoke) {
    throw new Error(
      'Embedded CUDA backend runs inside the native Windows Tauri app. Download the .exe from GitHub Actions to run GGUF models directly on your RTX 3070 Ti.'
    );
  }
  await invoke('ai_backend_start', {
    modelFilename,
    gpuLayers,
    ctxSize,
  });
  return getBackendStatus();
}

export async function stopBuiltInBackend(): Promise<NativeAiBackendStatus> {
  const invoke = getTauriInvoke();
  if (!invoke) return getBackendStatus();
  await invoke('ai_backend_stop');
  return getBackendStatus();
}
