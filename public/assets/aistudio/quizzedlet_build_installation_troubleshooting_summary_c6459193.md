# Quizzedlet Windows Build & Installation Troubleshooting Summary

This document summarizes all **12 issues** encountered while cloning, configuring, and compiling **Quizzedlet (`v2.6.0`)** into a Windows `.exe` (NSIS) and `.msi` (WiX) package, along with the exact terminal error messages, root causes, and fixes applied.

---

## 1. GitHub SSH Authentication Failure (`Permission denied (publickey)`)
* **When it occurred:** Attempting to clone the repository via SSH (`git clone git@github.com:edwardslu/Quizzedlet.git`).
* **Exact Error Line:**
  ```text
  git@github.com: Permission denied (publickey).
  fatal: Could not read from remote repository.
  ```
* **Root Cause:** No personal SSH public key was configured on your GitHub account (and repository Deploy Keys are single-repo only).
* **Resolution:** Switched to HTTPS cloning (`https://github.com/edwardslu/Quizzedlet.git`) using Git for Windows credential manager (or adding an `ed25519` key under GitHub **Account Settings → SSH and GPG keys**).

---

## 2. Missing Rust Toolchain (`cargo` Not Recognized)
* **When it occurred:** Running `scripts/build-exe.ps1` for the first time.
* **Exact Error Line:**
  ```text
  cargo : The term 'cargo' is not recognized as the name of a cmdlet, function, script file, or operable program. Check the spelling of the name, or if a path was included, verify that the path is correct and try again.
  ```
* **Root Cause:** Rust (`rustup`, `cargo`, `rustc`) and the MSVC C++ Build Tools required by Tauri v2 were not yet installed.
* **Resolution:** Installed `Rustlang.Rustup` and `Microsoft.VisualStudio.2022.BuildTools` (`VCTools` workload) via `winget` and restarted PowerShell.

---

## 3. Outdated Node.js Version (`v20.10.0` vs Required `22+`)
* **When it occurred:** Installing `npm@12.2.3` and running `scripts/build-exe.ps1` (which requires Node `22+` for Vite 8).
* **Exact Error Lines:**
  ```text
  npm ERR! code EBADENGINE
  npm ERR! engine Unsupported engine
  npm ERR! notsup Required: {"node":"^22.22.2 || ^24.15.0 || >=26.0.0"}
  npm ERR! notsup Actual:   {"npm":"10.2.3","node":"v20.10.0"}
  ```
* **Root Cause:** An older Node.js `v20.10.0` installation was active on the system.
* **Resolution:** Installed `OpenJS.NodeJS.LTS` (`v26.15.0`) via `winget`.

---

## 4. Old Node Path Shadowing Newly Installed Node (`Nodist` Precedence)
* **When it occurred:** After installing Node `v26.15.0` and opening a new PowerShell window, `build-exe.ps1` still reported `v20.10.0`.
* **Exact Error / Diagnostic Lines:**
  ```text
  Checking prerequisites (Node 22+, Rust 1.85+, Tauri CLI v2)...
  v20.10.0
  ```
  *(Diagnosed via `where.exe node`:)*
  ```text
  C:\Program Files (x86)\Nodist\bin\node.exe
  C:\Program Files\nodejs\node.exe
  ```
* **Root Cause:** A legacy **Nodist** binary directory appeared earlier in the Windows `PATH` environment variable than `C:\Program Files\nodejs\`.
* **Resolution:** Prepended `C:\Program Files\nodejs` to `$env:Path` so Node `v26.15.0` took priority.

---

## 5. Missing `package-lock.json` (`npm ci` Failure) & Missing `vite` Binary
* **When it occurred:** Running `scripts/build-exe.ps1` before dependencies were installed.
* **Exact Error Lines:**
  ```text
  npm ERR! code EUSAGE
  npm ERR! The `npm ci` command can only install with an existing package-lock.json or npm-shrinkwrap.json with lockfileVersion >= 1.
  ```
  Followed by:
  ```text
  'vite' is not recognized as an internal or external command, operable program or batch file.
  Error beforeBuildCommand `npm run build` failed with exit code 1
  ```
* **Root Cause:** The repository did not include a committed `package-lock.json`, causing `npm ci` to abort before installing `node_modules` (including `vite`).
* **Resolution:** Ran `npm install` to generate `package-lock.json` and populate `node_modules`.

---

## 6. `esbuild` Peer Dependency Conflict (`ERESOLVE`)
* **When it occurred:** Running `npm install` to generate `package-lock.json`.
* **Exact Error Lines:**
  ```text
  npm ERR! code ERESOLVE
  npm ERR! ERESOLVE could not resolve
  npm ERR! While resolving: vite@8.4.2
  npm ERR! Found: esbuild@0.25.12
  npm ERR! Could not resolve dependency:
  npm ERR! peerOptional esbuild@"^0.27.0 || ^0.28.0" from vite@8.4.2
  ```
* **Root Cause:** `package.json` pinned `esbuild@^0.25.0`, while `vite@8.4.2` declared a peer dependency on `esbuild` `^0.27.0 || ^0.28.0`.
* **Resolution:** Ran `npm install --legacy-peer-deps`, which installed all 182 packages cleanly and generated `package-lock.json`.

---

## 7. Invalid `reqwest` Feature Flag in `Cargo.toml`
* **When it occurred:** Compiling the Rust backend (`src-tauri`) after the Vite frontend succeeded.
* **Exact Error Lines:**
  ```text
  error: failed to select a version for `reqwest`.
      ... required by package `quizzedlet v2.6.0 (C:\Users\Edward\Documents\Personal Projects\Quizzedlet\src-tauri)`
  package `quizzedlet` depends on `reqwest` with feature `rustls-tls` but `reqwest` does not have that feature.
  ```
* **Root Cause:** `reqwest` `0.13.5` renamed the `rustls-tls` Cargo feature to `rustls`.
* **Resolution:** Replaced `rustls-tls` with `rustls` in `src-tauri\Cargo.toml`.

---

## 8. Missing Tauri Build Script (`src-tauri\build.rs` / `OUT_DIR` Not Set)
* **When it occurred:** Compiling `src-tauri\src\lib.rs` on `tauri::generate_context!()`.
* **Exact Error Lines:**
  ```text
  error: OUT_DIR env var is not set, do you have a build script?
    --> src\lib.rs:26:16
     |
  26 |         .build(tauri::generate_context!())
     |                ^^^^^^^^^^^^^^^^^^^^^^^^^^
  ```
* **Root Cause:** `src-tauri\build.rs` was missing from the repository, so Cargo never executed `tauri_build::build()` to populate `OUT_DIR`.
* **Resolution:** Created `src-tauri\build.rs` containing `fn main() { tauri_build::build(); }`.

---

## 9. Missing Application Icon (`src-tauri\icons\icon.ico` Not Found)
* **When it occurred:** Running `tauri-build` custom build script to compile Windows resources.
* **Exact Error Line:**
  ```text
  'C:\Users\Edward\Documents\Personal Projects\Quizzedlet\src-tauri\icons\icon.ico' not found; required for generating a Windows Resource file during tauri-build
  ```
* **Root Cause:** The `src-tauri\icons\` folder had no `icon.ico` file.
* **Resolution:** Generated valid placeholder icon assets inside `src-tauri\icons\`.

---

## 10. .NET Relative Path Resolution Mismatch (`C:\WINDOWS\system32`)
* **When it occurred:** Calling `[IO.File]::WriteAllBytes("src-tauri\icons\icon.ico", ...)` with a relative path in PowerShell.
* **Exact Error Line:**
  ```text
  Exception calling "WriteAllBytes" with "2" argument(s): "Could not find a part of the path 'C:\WINDOWS\system32\src-tauri\icons\icon.ico'."
  ```
* **Root Cause:** .NET static file methods resolve relative paths against the process working directory (`C:\WINDOWS\system32`) rather than PowerShell's `$PWD`.
* **Resolution:** Prefixed paths explicitly with `$PWD\src-tauri\icons\`.

---

## 11. Invalid BMP DIB Header Rejected by Windows Resource Compiler (`RC2176`)
* **When it occurred:** Compiling the initial zero-filled placeholder `icon.ico` with `RC.EXE`.
* **Exact Error Line:**
  ```text
  C:\Users\Edward\Documents\Personal Projects\Quizzedlet\src-tauri\target\x86_64-pc-windows-msvc\release\build\quizzedlet\902e050723cf1564\out\resource.rc(26) : error RC2176 : old DIB in C:\Users\Edward\Documents\Personal Projects\Quizzedlet\src-tauri\icons\icon.ico; pass it through SDKPAINT
  ```
* **Root Cause:** `RC.EXE` rejected a zeroed-out BMP DIB header inside the `.ico` container.
* **Resolution:** Embedded valid PNG data inside a 22-byte `.ico` header (and later placed a valid `.ico` file in `src-tauri\icons\`).

---

## 12. Python-Style Comment Syntax Error in `src-tauri\src\main.rs`
* **When it occurred:** Compiling the Rust binary entry point `src-tauri\src\main.rs`.
* **Exact Error Lines:**
  ```text
  error: expected one of `!` or `[`, found `Prevents`
   --> src\main.rs:1:3
    |
  1 | # Prevents additional console window on Windows in release builds
    |   ^^^^^^^^ expected one of `!` or `[`
  ```
* **Root Cause:** Line 1 of `src-tauri\src\main.rs` started with `# ` instead of a Rust `// ` comment, causing `rustc` to parse it as an inner attribute (`#![...]`).
* **Resolution:** Replaced leading `# ` with `// ` in `src-tauri\src\main.rs`, after which both **`Quizzedlet_2.6.0_x64-setup.exe`** and **`Quizzedlet_2.6.0_x64_en-US.msi`** compiled and bundled successfully.