use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;

pub const BUILTIN_AI_PORT: u16 = 18432;

pub struct AiBackendState {
    pub child: Mutex<Option<Child>>,
    pub active_model: Mutex<Option<String>>,
    pub gpu_layers: Mutex<i32>,
}

impl Default for AiBackendState {
    fn default() -> Self {
        Self {
            child: Mutex::new(None),
            active_model: Mutex::new(None),
            gpu_layers: Mutex::new(99),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AiBackendStatus {
    pub running: bool,
    pub endpoint: String,
    pub active_model: Option<String>,
    pub models_dir: String,
    pub available_models: Vec<String>,
    pub server_binary_found: bool,
    pub server_binary_path: Option<String>,
    pub expected_binary_dir: String,
    pub gpu_layers: i32,
}

pub fn models_dir() -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Ok(local) = std::env::var("LOCALAPPDATA") {
            return PathBuf::from(local).join("KuroRoom").join("models");
        }
    }
    if let Ok(home) = std::env::var("HOME") {
        return PathBuf::from(home).join(".kuro-room").join("models");
    }
    PathBuf::from("models")
}

pub fn find_server_binary() -> Option<PathBuf> {
    let candidates = [
        // Bundled alongside Kuro Room executable
        std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.join("llama-server.exe"))),
        std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.join("bin").join("llama-server.exe"))),
        Some(models_dir().join("..").join("bin").join("llama-server.exe")),
    ];
    for c in candidates.into_iter().flatten() {
        if c.exists() {
            return Some(c);
        }
    }
    None
}

pub fn list_local_gguf_models() -> Vec<String> {
    let dir = models_dir();
    let _ = fs::create_dir_all(&dir);
    let mut out = Vec::new();
    if let Ok(entries) = fs::read_dir(dir) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("gguf"))
                .unwrap_or(false)
            {
                if let Some(name) = p.file_name().and_then(|n| n.to_str()) {
                    out.push(name.to_string());
                }
            }
        }
    }
    out.sort();
    out
}

pub fn get_status(state: &AiBackendState) -> AiBackendStatus {
    let mut guard = state.child.lock().unwrap();
    let running = if let Some(child) = guard.as_mut() {
        match child.try_wait() {
            Ok(None) => true,
            _ => {
                *guard = None;
                false
            }
        }
    } else {
        false
    };
    let active_model = state.active_model.lock().unwrap().clone();
    let gpu_layers = *state.gpu_layers.lock().unwrap();
    AiBackendStatus {
        running,
        endpoint: format!("http://127.0.0.1:{}", BUILTIN_AI_PORT),
        active_model: if running { active_model } else { None },
        models_dir: models_dir().to_string_lossy().to_string(),
        available_models: list_local_gguf_models(),
        server_binary_found: find_server_binary().is_some(),
        gpu_layers,
    }
}

/// Starts Kuro Room's own embedded local llama-server GPU sidecar on 127.0.0.1:18432
/// with full CUDA/Vulkan RTX 3070 Ti offload (-ngl 99) and all CPU threads.
pub fn start_backend(
    state: &AiBackendState,
    model_filename: String,
    gpu_layers: i32,
    ctx_size: u32,
) -> Result<AiBackendStatus, String> {
    let _ = stop_backend(state);

    let bin = find_server_binary().ok_or_else(|| {
        "Embedded inference binary (llama-server.exe) not found next to Kuro Room executable. Place CUDA llama-server.exe inside the app bin/ folder.".to_string()
    })?;
    let model_path = models_dir().join(&model_filename);
    if !model_path.exists() {
        return Err(format!("Model file not found: {}", model_path.display()));
    }

    let threads = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(8)
        .to_string();

    let child = Command::new(bin)
        .args([
            "-m",
            &model_path.to_string_lossy(),
            "--host",
            "127.0.0.1",
            "--port",
            &BUILTIN_AI_PORT.to_string(),
            "-ngl",
            &gpu_layers.to_string(),
            "-c",
            &ctx_size.clamp(2048, 32768).to_string(),
            "-t",
            &threads,
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Failed to launch built-in AI backend: {}", e))?;

    *state.child.lock().unwrap() = Some(child);
    *state.active_model.lock().unwrap() = Some(model_filename);
    *state.gpu_layers.lock().unwrap() = gpu_layers;

    Ok(get_status(state))
}

pub fn stop_backend(state: &AiBackendState) -> Result<AiBackendStatus, String> {
    let mut guard = state.child.lock().unwrap();
    if let Some(mut child) = guard.take() {
        let _ = child.kill();
        let _ = child.wait();
    }
    *state.active_model.lock().unwrap() = None;
    drop(guard);
    Ok(get_status(state))
}
