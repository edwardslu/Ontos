# Quizzedlet Windows Desktop (.exe / .msi) Build Script — Mainstream Compatible
$ErrorActionPreference = "Stop"

function Test-NodeVersionSupported {
    param([string]$VersionText)
    if ($VersionText -match '^v(\d+)\.(\d+)\.(\d+)') {
        $major = [int]$Matches[1]
        $minor = [int]$Matches[2]
        return ($major -gt 20) -or ($major -eq 20 -and $minor -ge 19)
    }
    return $false
}

# Guard against older Node managers (e.g. Nodist running v20.10.0) shadowing C:\Program Files\nodejs
$StandardNodeDir = "C:\Program Files\nodejs"
$CurrentNodeVer = (& node -v 2>$null)
if (-not (Test-NodeVersionSupported $CurrentNodeVer) -and (Test-Path "$StandardNodeDir\node.exe")) {
    Write-Host "Active Node ($CurrentNodeVer) is older than v20.19.0; prioritizing $StandardNodeDir..." -ForegroundColor Yellow
    $env:Path = "$StandardNodeDir;$env:Path"
    $CurrentNodeVer = (& node -v 2>$null)
}

Write-Host "Checking prerequisites (Node 20.19 LTS+, Rust 1.77+, Tauri CLI v2)..." -ForegroundColor Cyan
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Error "Node.js 20.19 LTS+ is required. Install via: winget install OpenJS.NodeJS.LTS"
    exit 1
}
if (-not (Test-NodeVersionSupported $CurrentNodeVer)) {
    Write-Error "Node.js $CurrentNodeVer is too old for Vite 8 (requires Node >=20.19.0 or >=22.12.0). Update via: winget install OpenJS.NodeJS.LTS or remove older Nodist shims from PATH."
    exit 1
}
if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
    Write-Error "Rust toolchain is required. Install via: winget install Rustlang.Rustup"
    exit 1
}

node -v
cargo --version
rustc --version

Write-Host "Installing npm dependencies..." -ForegroundColor Cyan
if (Test-Path "package-lock.json") {
    npm ci
    if ($LASTEXITCODE -ne 0) {
        Write-Host "package-lock.json is out of sync with package.json; running npm install to refresh lockfile..." -ForegroundColor Yellow
        npm install
        if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    }
} else {
    npm install
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

Write-Host "Building frontend bundle..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) {
    Write-Error "Frontend build failed (exit code $LASTEXITCODE)."
    exit $LASTEXITCODE
}

Write-Host "Building Windows NSIS (.exe) and MSI installers..." -ForegroundColor Cyan
npx --yes @tauri-apps/cli@^2 build --target x86_64-pc-windows-msvc --bundles nsis,msi
if ($LASTEXITCODE -ne 0) {
    Write-Error "Tauri Windows build failed (exit code $LASTEXITCODE)."
    exit $LASTEXITCODE
}

Write-Host "Artifacts ready under src-tauri\target\x86_64-pc-windows-msvc\release\bundle\" -ForegroundColor Green
