#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod pipeline;

use pipeline::{process_rgba_parallel, ToneParams};
use std::fs;
use std::path::Path;

#[tauri::command]
fn get_hardware_info() -> serde_json::Value {
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);
    serde_json::json!({
        "cpuThreads": cores,
        "gpuBackend": "wgpu (DX12 / Vulkan)",
        "wgslShaderReady": true
    })
}

#[tauri::command]
fn export_image_rayon(input_path: String, output_path: String, params: ToneParams, quality: u8) -> Result<String, String> {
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
        let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(file, quality.clamp(50, 100));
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

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            get_hardware_info,
            export_image_rayon,
            write_sidecar_recipe
        ])
        .run(tauri::generate_context!())
        .expect("error while running Kuro Room");
}
