#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod ai_backend;
mod pipeline;
mod raw;

use ai_backend::{get_status, start_backend, stop_backend, AiBackendState, AiBackendStatus};
use pipeline::{process_rgba_parallel, ToneParams};
use raw::{extract_raw_batch_parallel, RawPreviewResult};
use std::fs;
use std::path::Path;
use tauri::State;

#[tauri::command]
fn get_hardware_info() -> serde_json::Value {
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);
    serde_json::json!({
        "cpuThreads": cores,
        "gpuBackend": "wgpu (DX12 / Vulkan) + CUDA llama-server",
        "wgslShaderReady": true
    })
}

#[tauri::command]
fn extract_raw_previews_batch(paths: Vec<String>, cache_dir: String) -> Vec<RawPreviewResult> {
    extract_raw_batch_parallel(paths, cache_dir)
}

#[tauri::command]
fn ai_backend_status(state: State<'_, AiBackendState>) -> AiBackendStatus {
    get_status(&state)
}

#[tauri::command]
fn ai_backend_start(
    state: State<'_, AiBackendState>,
    model_filename: String,
    gpu_layers: i32,
    ctx_size: u32,
) -> Result<AiBackendStatus, String> {
    start_backend(&state, model_filename, gpu_layers, ctx_size)
}

#[tauri::command]
fn ai_backend_stop(state: State<'_, AiBackendState>) -> Result<AiBackendStatus, String> {
    stop_backend(&state)
}

#[tauri::command]
fn export_image_rayon(
    input_path: String,
    output_path: String,
    params: ToneParams,
    quality: u8,
) -> Result<String, String> {
    let img = image::open(&input_path).map_err(|e| format!("Decode error: {}", e))?;
    let mut rgba = img.to_rgba8();
    process_rgba_parallel(rgba.as_mut(), &params);

    let out_path = Path::new(&output_path);
    if let Some(parent) = out_path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }

    if output_path.to_lowercase().ends_with(".png") {
        rgba.save(&output_path).map_err(|e| e.to_string())?;
    } else {
        let rgb = image::DynamicImage::ImageRgba8(rgba).to_rgb8();
        let file = fs::File::create(&output_path).map_err(|e| e.to_string())?;
        let mut encoder =
            image::codecs::jpeg::JpegEncoder::new_with_quality(file, quality.clamp(50, 100));
        encoder
            .encode(&rgb, rgb.width(), rgb.height(), image::ExtendedColorType::Rgb8)
            .map_err(|e| e.to_string())?;
    }
    Ok(output_path)
}

#[tauri::command]
fn write_sidecar_recipe(photo_path: String, recipe_json: String) -> Result<String, String> {
    let sidecar = format!("{}.kuro.json", photo_path);
    fs::write(&sidecar, recipe_json).map_err(|e| e.to_string())?;
    Ok(sidecar)
}

#[tauri::command]
fn open_local_folder(path: String) -> Result<(), String> {
    let p = Path::new(&path);
    let _ = fs::create_dir_all(p);
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {}", e))?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {}", e))?;
    }
    #[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
    {
        std::process::Command::new("xdg-open")
            .arg(&path)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {}", e))?;
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .manage(AiBackendState::default())
        .invoke_handler(tauri::generate_handler![
            get_hardware_info,
            extract_raw_previews_batch,
            ai_backend_status,
            ai_backend_start,
            ai_backend_stop,
            open_local_folder,
            export_image_rayon,
            write_sidecar_recipe
        ])
        .run(tauri::generate_context!())
        .expect("error while running Kuro Room");
}
