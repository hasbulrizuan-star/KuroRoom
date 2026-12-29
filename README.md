# Kuro Room — Local Darkroom & Culling Studio

A minimalist, local-first photo catalog, culling, and linear-light RAW editing studio inspired by Adobe Lightroom. Zero cloud dependencies, zero camera/tethering/viewfinder bloat.

## Architecture

- **Frontend (React 19 + TypeScript + Tailwind CSS v4 + WebGL2)**:
  - `src/engine/toneMath.ts` — Strictly monotonic (`f'(l) > 0`), `C¹`-smooth, zone-isolated Rec.709 linear-light tone pipeline (Shadows `[0, 0.19]`, Midtones `[0.19, 0.36]` untouched, Highlights `(0.36, ∞)`, Blacks `[0, 0.08]`, Whites `(0.52, ∞)`).
  - `src/engine/webglRenderer.ts` — Real-time 60 fps WebGL2 GLSL shader pipeline (profiles, `.cube` 3D LUT, monotonic tone, tone curve, 8-band HSL, 3-way grading wheels, golden-angle disc bokeh, halation, bloom, grain, vignette, up to 4 GPU-composited masks, before/after split compare).
  - `src/engine/cpuRenderer.ts` & `src/engine/exportWorker.ts` — Exact matching CPU fallback renderer running inside a configurable multi-threaded Web Worker pool.
  - `src/engine/cvAnalysis.ts` — On-device 20×20 face/skin finder (YCbCr + CIE Lab + shadow-normalized skin + highlight-ring expansion), ITA° typology, strict face highlight ceiling, 20×20 dark-object anti-haze black anchor, 4-signal Auto WB, Laplacian blur/motion blur score, and 64-bit dHash burst grouping.
  - `src/engine/masking.ts` — 32 mask targets across 5 categories (People, Animals, Scenery, Objects, Manual) with feathered alpha raster generation and interactive brush painting.
  - `src/engine/localLlm.ts` — Local LLM engine supporting Ollama, LM Studio, and OpenAI-compatible endpoints with strict JSON schema validation & clamping and transparent offline CV fallback.
- **Native Windows Desktop Shell (`src-tauri/`)**:
  - Rust + Tauri v2 desktop application targeting Windows 10/11 (`.exe` / `.msi`).
  - `src-tauri/src/pipeline.rs` — Multi-threaded `rayon` CPU export mirroring the exact linear-light math across all CPU cores.
  - `src-tauri/src/shader.wgsl` — Native WGSL compute shader for **RTX 3070 Ti** and modern GPUs via `wgpu` (DirectX 12 / Vulkan).

## Connecting a Local LLM (Offline)

### Option A — Ollama (`http://localhost:11434`)
1. Install Ollama for Windows from `https://ollama.com`.
2. Pull a vision model:
   ```powershell
   ollama pull qwen2.5-vl:7b
   ```
   *(Alternatives: `llama3.2-vision`, `gemma3:4b`, `llava:7b`)*
3. Enable CORS if running from the browser preview:
   ```powershell
   setx OLLAMA_ORIGINS "*"
   ```
   Restart Ollama, then open **Local LLM** in the top bar and click **Test & Fetch Models**.

### Option B — LM Studio (`http://localhost:1234`)
1. Load a vision/text model in LM Studio (e.g., `Qwen2.5-VL-7B-Instruct`).
2. Start the **Local Server** on port `1234` and enable **CORS**.
3. Open **Local LLM** in Kuro Room, select **LM Studio**, and click **Test & Fetch Models**.

## Bundling Optional Local MediaPipe Models

To upgrade heuristic masks to full neural segmentation offline, place these assets under `public/mediapipe/`:
- `selfie_multiclass_256x256.tflite`
- `deeplab_v3.tflite`
- `face_landmarker.task`
- MediaPipe WASM runtime files

Kuro Room runs seamlessly without them using built-in on-device CV/chroma/spatial masking.

## Building for Windows 10/11 (Rust / Tauri)

```powershell
./scripts/build-windows.ps1
```

Installer artifacts (`.msi` and `.exe`) will be written to `src-tauri/target/release/bundle/`.
