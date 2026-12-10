# Quizzedlet Windows Desktop (.exe / .msi) Build Script — Mainstream Compatible
$ErrorActionPreference = "Stop"

# Guard against older Node managers (e.g. Nodist) shadowing C:\Program Files\nodejs
$StandardNodeDir = "C:\Program Files\nodejs"
if (Test-Path "$StandardNodeDir\node.exe") {
    $CurrentNodeVer = (& node -v 2>$null)
    if (-not $CurrentNodeVer -or [int]($CurrentNodeVer -replace '^v(\d+).*','$1') -lt 20) {
        Write-Host "Prioritizing $StandardNodeDir ahead of older Node installation..." -ForegroundColor Yellow
        $env:Path = "$StandardNodeDir;$env:Path"
    }
}

Write-Host "Checking prerequisites (Node 20 LTS+, Rust 1.77+, Tauri CLI v2)..." -ForegroundColor Cyan
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js 20 LTS+ is required. Install via: winget install OpenJS.NodeJS.LTS"
}
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    Write-Error "Rust toolchain is required. Install via: winget install Rustlang.Rustup"
}

node -v
cargo --version
rustc --version

Write-Host "Installing npm dependencies..." -ForegroundColor Cyan
if (Test-Path "package-lock.json") {
    npm ci
} else {
    npm install
}

Write-Host "Building frontend bundle..." -ForegroundColor Cyan
npm run build

Write-Host "Building Windows NSIS (.exe) and MSI installers..." -ForegroundColor Cyan
npx @tauri-apps/cli@^2 build --target x86_64-pc-windows-msvc --bundles nsis,msi

Write-Host "Artifacts ready under src-tauri\target\x86_64-pc-windows-msvc\release\bundle\" -ForegroundColor Green
