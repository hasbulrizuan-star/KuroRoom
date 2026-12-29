# Kuro Room — Windows 10/11 Desktop Build Script (Tauri v2 + Rust + RTX 3070 Ti wgpu/rayon)
$ErrorActionPreference = "Stop"

Write-Host "==> Checking prerequisites (Node, Rust/Cargo)..." -ForegroundColor Cyan
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Node.js 20+ is required."
}
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    throw "Rust toolchain is required. Install from https://rustup.rs"
}

Write-Host "==> Installing frontend dependencies..." -ForegroundColor Cyan
npm install

Write-Host "==> Type-checking TypeScript..." -ForegroundColor Cyan
npx tsc --noEmit

Write-Host "==> Building Vite frontend bundle..." -ForegroundColor Cyan
npm run build

Write-Host "==> Building native Windows installer (.msi / .exe) with Tauri v2..." -ForegroundColor Cyan
npx tauri build

Write-Host "==> Done. Installer artifacts are in src-tauri/target/release/bundle/" -ForegroundColor Green
