# Quizzedlet Update & Local Ollama Runtime Summary

This document summarizes the issues encountered after pulling the latest update (`b7f4cef`, which resolved the earlier `Cargo.toml`, `build.rs`, `icon.ico`, and `main.rs` build issues), along with a ready-to-paste AI Studio prompt instruction for automatic Gemma 3 / Gemma 4 (`e4b`) detection and one-click downloading.

---

## Part I — Issues Encountered on the Updated Version

### 1. Git Merge Conflict on Local Build Hotfixes (`git pull`)
* **When it occurred:** Pulling commit `b7f4cef` while local build hotfixes were still in the working tree.
* **Exact Error Lines:**
  ```text
  error: Your local changes to the following files would be overwritten by merge:
          package.json
          src-tauri/Cargo.toml
          src-tauri/src/main.rs
          src-tauri/tauri.conf.json
  error: The following untracked working tree files would be overwritten by merge:
          src-tauri/build.rs
          src-tauri/icons/icon.ico
          src-tauri/icons/icon.png
  ```
* **Root Cause:** The upstream commit included those fixes directly, conflicting with the local copies.
* **Resolution:** Ran `git fetch origin` and `git reset --hard origin/main` to sync cleanly with the updated repository.

### 2. Out-of-Sync `package-lock.json` & Recurring `Nodist` Node `v20.10.0` (`styleText` SyntaxError)
* **When it occurred:** Running `scripts/build-exe.ps1` in a new PowerShell window after pulling `b7f4cef` (which added `jszip` and `pdfjs-dist`).
* **Exact Error Lines:**
  ```text
  npm ERR! `npm ci` can only install packages when your package.json and package-lock.json or npm-shrinkwrap.json are in sync. Please update your lock file with `npm install` before continuing.
  npm ERR! Missing: jszip@3.10.2 from lock file
  npm ERR! Missing: pdfjs-dist@6.5.438 from lock file
  npm ERR! Invalid: lock file's esbuild@0.25.12 does not satisfy esbuild@0.28.2
  ```
  Followed by:
  ```text
  SyntaxError: The requested module 'node:util' does not provide an export named 'styleText'
  Node.js v20.10.0
  ```
* **Root Cause:** Opening a fresh PowerShell session reverted `PATH` precedence back to legacy `Nodist` (`v20.10.0`, which lacks `util.styleText`), and the old local `package-lock.json` did not match the updated `package.json`.
* **Resolution:** Prepended `C:\Program Files\nodejs` to `$env:Path`, deleted `package-lock.json`, ran `npm install --legacy-peer-deps`, and rebuilt.

### 3. Tauri WebView2 `Origin` Blocked by Ollama (`HTTP 403 Forbidden`)
* **When it occurred:** Probing `http://localhost:11434/api/tags` from the compiled desktop `.exe` against a running Ollama instance.
* **Exact Error / Log Lines:**
  ```text
  [GIN] 2026/12/09 - 18:38:00 | 403 | 0s | 127.0.0.1 | GET "/api/tags"
  [18:38:00] Connection refused or blocked by browser CORS; desktop EXE handles ...
  ```
* **Root Cause:** Tauri's Windows WebView2 sends `Origin: http://tauri.localhost`, which Ollama rejects with `403 Forbidden` unless `OLLAMA_ORIGINS` allows it.
* **Resolution:** Saved `[Environment]::SetEnvironmentVariable("OLLAMA_ORIGINS", "*", "User")` so Ollama accepts requests from the desktop app.

### 4. Port `11434` Already Bound (`bind: Only one usage of each socket address`)
* **When it occurred:** Running `ollama serve` manually in PowerShell while Ollama's Windows background daemon was already running.
* **Exact Error Line:**
  ```text
  Error: listen tcp 127.0.0.1:11434: bind: Only one usage of each socket address (protocol/network address/port) is normally permitted.
  ```
* **Root Cause:** Ollama's background service had already bound `127.0.0.1:11434` (which Quizzedlet attached to automatically: `Attached to running Ollama instance (managed_by_us = false)`).
* **Resolution:** No manual `ollama serve` needed when the background daemon is already active.

### 5. Missing Reasoning Model Tag (`HTTP 404` on `/v1/chat/completions`)
* **When it occurred:** Clicking **Generate Deck** with 21 PDFs (`196,877 chars`) even after `gemma4:e4b` finished downloading (`ollama list` showed `gemma4:e4b`, `gemma3:4b`, `gemma3:270m`).
* **Exact Error / Log Lines:**
  ```text
  [GIN] 2026/12/09 - 18:45:53 | 404 | 3.3635ms | 127.0.0.1 | POST "/v1/chat/completions"
  Local Ollama responded with HTTP 404. Ensure Ollama is running on http://localhost:11434.
  ```
* **Root Cause:** While the **Local Workhorse Model** (`gemma4:e4b`) was downloaded, multi-document deck generation routed to the **Local Reasoning Model** (`gemma4:12b`), which was not installed locally—causing Ollama to return `HTTP 404` (model not found), and the Reasoning dropdown did not allow selecting `gemma4:e4b` or `gemma3:4b`.
* **Resolution:** Aliased `ollama cp gemma4:e4b gemma4:12b` (or pulled `ollama pull gemma4:12b`).

---

## Part II — AI Studio Prompt Instruction: Auto-Detect Gemma 3 / Gemma 4 (`e4b`) & One-Click Download

Paste the following prompt into **Google AI Studio** so the app automatically detects installed Gemma 3 / Gemma 4 models, avoids `HTTP 404` errors, and provides a one-step download button when missing:

```text
Update the Local Ollama integration and Backends UI in Quizzedlet so the app automatically detects installed Gemma 3 / Gemma 4 models and prevents HTTP 404 missing-model errors:

1. **Auto-Detect Installed Models on Startup & Daemon Probe (`GET /api/tags`)**:
   - Whenever the app launches, opens the Backends tab, or probes Ollama, query `GET <endpoint>/api/tags` (via Rust Tauri command on desktop to avoid CORS, or direct fetch in browser) and parse `models[].name`.
   - Specifically check for installed Gemma 3 and Gemma 4 tags (such as `gemma4:e4b`, `gemma4:12b`, `gemma4:27b`, `gemma3:4b`, `gemma3:12b`, `gemma3:270m`).
   - Display a live status badge next to both the **Local Workhorse Model** and **Local Reasoning Model** selectors showing `✓ Installed (<size>)` in green or `Not Downloaded` in amber.

2. **Smart Model Fallback & Flexible Dropdowns (Prevent HTTP 404)**:
   - Allow `gemma4:e4b` and `gemma3:4b` as selectable options in BOTH the **Local Workhorse Model** and **Local Reasoning Model** dropdowns, plus dynamically list any installed tags returned by `/api/tags`.
   - If the configured Reasoning Model (e.g., `gemma4:12b`) is NOT in the installed `/api/tags` list, automatically fall back to an installed model (preferring `gemma4:e4b`, then `gemma3:12b`, then `gemma3:4b`) and log a clear notice in the Lifecycle Console instead of sending an uninstalled tag and failing with HTTP 404.

3. **One-Step Download Button When Missing (`POST /api/pull`)**:
   - If `gemma4:e4b` (or any Gemma 3/4 model) is not downloaded locally, display a prominent banner in both the **Backends** tab and the **Generate Study Deck** modal:
     *"Gemma 4 (e4b) is not downloaded yet."* with a single primary button: **`Download Gemma 4 (e4b)`** (and a secondary option for `Gemma 3 (4B)`).
   - Clicking the button streams `POST <endpoint>/api/pull` (`{ "name": "gemma4:e4b", "stream": true }`), renders a live progress bar (`status`, `completed / total` MB/GB, percentage), and upon completion automatically refreshes `/api/tags`, selects `gemma4:e4b`, and enables deck generation with zero manual terminal commands.
```