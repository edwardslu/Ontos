# Quizzedlet Windows Desktop (.exe / .msi) Build Script — December 2026 Standards
$ErrorActionPreference = "Stop"

Write-Host "Checking prerequisites (Node 22+, Rust 1.85+, Tauri CLI v2)..." -ForegroundColor Cyan
node -v
cargo --version
rustc --version

Write-Host "Installing npm dependencies and compiling Vite 8 frontend..." -ForegroundColor Cyan
npm ci
npm run build

Write-Host "Building signed Windows NSIS (.exe) and MSI installers..." -ForegroundColor Cyan
npx @tauri-apps/cli@latest build --target x86_64-pc-windows-msvc --bundles nsis,msi

Write-Host "Artifacts ready under src-tauri\target\x86_64-pc-windows-msvc\release\bundle\" -ForegroundColor Green
