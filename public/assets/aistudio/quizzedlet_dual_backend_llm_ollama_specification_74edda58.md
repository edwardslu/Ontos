# Quizzedlet — Dual-Backend LLM & Zero-Touch Ollama Specification

## 1. Overview
Quizzedlet is a desktop study application (built with **Tauri** + React/Vite to minimize idle RAM/VRAM overhead) that supports two interchangeable AI backends:
1. **Cloud Backend (Gemini API):** High-context, fast structured generation for large multi-file uploads, cross-lecture dependency graphs, and complex grading.
2. **Local Backend (Ollama + Gemma 3 / 4):** Zero-cost, offline, privacy-first inference running locally on the user's GPU with **zero manual Ollama interaction** required.

---

## 2. Unified API Client & Model Routing

### Unified OpenAI-Compatible Adapter
Both backends expose OpenAI-compatible chat completion and structured JSON schema endpoints:
* **Gemini API:** `https://generativelanguage.googleapis.com/v1beta/openai/`
* **Local Ollama:** `http://localhost:11434/v1`

Routing both providers through a single client adapter allows flashcard, quiz, and concept-graph generators to share one prompt and schema pipeline—swapping only `baseURL`, `apiKey`, and `model` in app settings.

### Model Routing Strategy
| Workload | Recommended Cloud Model (Gemini API) | Recommended Local Model (Ollama) | Notes |
| :--- | :--- | :--- | :--- |
| **Default Workhorse** (PDF/slide parsing, flashcards, standard MCQs) | Flash-class (e.g., Gemini 4 Hydrogen) | `gemma3:4b` / `gemma4:4b` | Fast latency, low credit burn, fits comfortably in 8–12 GB VRAM. |
| **Complex Reasoning** (Cross-lecture dependency graphs, debugging questions, free-response grading) | Pro-class (e.g., Gemini 4 Argon) | `gemma3:12b` (quantized) | Use Pro-class only as an explicit step-up to preserve API credits. |

### Structured Output Reliability (Local Models)
* Keep JSON schemas flat when targeting local 4B models.
* Batch large quiz generations into chunks of **10–15 questions per request** locally to prevent schema drift.
* Include a lightweight client-side JSON repair/retry fallback before rendering cards.

---

## 3. Zero-Touch Ollama Lifecycle Management

The user should never need to open a terminal, manually launch Ollama, or manage model downloads. The desktop app orchestrates the full lifecycle behind a single initialization pipeline and a compact header status pill.

### 3.1 Startup & Auto-Detection (`bootstrap_ollama`)
1. **Health Check:** Send `GET http://localhost:11434/api/tags` with a short timeout (~500ms).
   * **If `200 OK`:** Ollama is already running externally. Attach to it and set `managed_by_us = false` so the app never terminates a session used by another project.
   * **If Connection Refused:** Locate `ollama.exe` (checking `%LOCALAPPDATA%\Programs\Ollama\ollama.exe` before falling back to system `PATH`), spawn `ollama serve` silently in the background, set `managed_by_us = true`, and poll `/api/tags` every 250ms (up to 6 seconds) until ready.
   * **If Not Installed:** Display a one-click **"Install Ollama"** prompt or automatically fall back to the Gemini API.
2. **Automatic Model Verification & Pull (`POST /api/pull`):**
   * Inspect the `models` array from `/api/tags` for the configured target model (e.g., `gemma3:4b`).
   * If missing, automatically call `POST http://localhost:11434/api/pull` with `{"name": "<target_model>", "stream": true}` and stream NDJSON download progress (`completed` / `total` bytes) into an in-app progress bar.
3. **VRAM Pre-Warming (`POST /api/generate`):**
   * Send an empty warm-up request (`{"model": "<target_model>", "prompt": "", "keep_alive": "15m"}`) in the background so model weights load into GPU VRAM before the user triggers their first generation.

### 3.2 Clean Shutdown & User Override (`shutdown_ollama`)
* **UI Controls:** Provide a header status pill (`Ready` / `Starting` / `Stopped`), a manual **Start/Stop Ollama** button, and a **"Keep Ollama running on exit"** toggle (default: `off`, meaning `auto_stop = true`).
* **On Application Exit:**
  * Check `if (managed_by_us && auto_stop)`:
    1. **Immediate VRAM Flush:** Send `POST http://localhost:11434/api/generate` with `{"model": "<active_model>", "keep_alive": 0}` so GPU VRAM is freed immediately instead of waiting for Ollama's default 5-minute timeout.
    2. **Process Tree Termination:** Terminate the spawned Ollama process tree cleanly so no orphaned runner processes remain.
  * If `auto_stop` is disabled or `managed_by_us` is `false`, leave Ollama running untouched.

---

## 4. Windows-Specific Implementation Requirements

* **Suppress Console Window:** Spawn `ollama serve` with the Windows `CREATE_NO_WINDOW` flag (`0x08000000`) in Rust (`std::os::windows::process::CommandExt`) so no `cmd.exe` window flashes on startup.
* **Clean Process Tree Kill:** Use `taskkill /F /T /PID <pid>` (with `CREATE_NO_WINDOW`) on exit to ensure both the parent server and any child runner processes terminate cleanly.
* **Windows Startup Auto-Launch Note:** By default, the Windows Ollama installer registers `Ollama` in **Task Manager → Startup apps**. Disabling that startup entry allows Quizzedlet to be the sole controller of when Ollama runs and consumes VRAM.

---

## 5. Reference Tauri (Rust) Orchestrator

```rust
use serde::Deserialize;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Mutex;
use tauri::{Emitter, State, Window};

const CREATE_NO_WINDOW: u32 = 0x08000000;

pub struct OllamaManager {
    pub child: Mutex<Option<Child>>,
    pub managed_by_us: Mutex<bool>,
    pub auto_stop: Mutex<bool>,
    pub active_model: Mutex<String>,
}

#[derive(Deserialize)]
struct TagsResponse {
    models: Vec<ModelEntry>,
}

#[derive(Deserialize)]
struct ModelEntry {
    name: String,
}

fn find_ollama_binary() -> PathBuf {
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let default_path = PathBuf::from(local_app_data)
            .join("Programs")
            .join("Ollama")
            .join("ollama.exe");
        if default_path.exists() {
            return default_path;
        }
    }
    PathBuf::from("ollama") // Fallback to system PATH
}

#[tauri::command]
pub async fn bootstrap_ollama(
    window: Window,
    state: State<'_, OllamaManager>,
    target_model: String,
) -> Result<String, String> {
    let client = reqwest::Client::new();
    let tags_url = "http://localhost:11434/api/tags";

    // 1. Start daemon if not already running
    if client.get(tags_url).send().await.is_err() {
        let bin = find_ollama_binary();
        let child = Command::new(bin)
            .arg("serve")
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Could not start Ollama: {e}"))?;

        *state.child.lock().unwrap() = Some(child);
        *state.managed_by_us.lock().unwrap() = true;

        let mut ready = false;
        for _ in 0..24 {
            tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            if client.get(tags_url).send().await.is_ok() {
                ready = true;
                break;
            }
        }
        if !ready {
            return Err("Ollama server failed to respond on port 11434".into());
        }
    }

    // 2. Check if target model is installed; auto-pull if missing
    let tags: TagsResponse = client
        .get(tags_url)
        .send()
        .await
        .map_err(|e| e.to_string())?
        .json()
        .await
        .map_err(|e| e.to_string())?;

    let installed = tags
        .models
        .iter()
        .any(|m| m.name == target_model || m.name.starts_with(&format!("{target_model}:")));

    if !installed {
        let _ = window.emit("ollama-status", format!("Downloading {target_model}..."));
        let mut resp = client
            .post("http://localhost:11434/api/pull")
            .json(&serde_json::json!({ "name": target_model, "stream": true }))
            .send()
            .await
            .map_err(|e| e.to_string())?;

        while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
            let text = String::from_utf8_lossy(&chunk);
            let _ = window.emit("ollama-pull-progress", text.to_string());
        }
    }

    // 3. Pre-warm model into VRAM
    let _ = window.emit("ollama-status", "Loading model into VRAM...");
    let _ = client
        .post("http://localhost:11434/api/generate")
        .json(&serde_json::json!({
            "model": target_model,
            "prompt": "",
            "keep_alive": "15m"
        }))
        .send()
        .await;

    *state.active_model.lock().unwrap() = target_model;
    let _ = window.emit("ollama-status", "Ready");
    Ok("ready".into())
}

pub fn shutdown_ollama(state: &OllamaManager) {
    let should_stop = *state.auto_stop.lock().unwrap() && *state.managed_by_us.lock().unwrap();
    if !should_stop {
        return;
    }

    // Unload VRAM synchronously before killing process tree
    let model = state.active_model.lock().unwrap().clone();
    if !model.is_empty() {
        let _ = reqwest::blocking::Client::new()
            .post("http://localhost:11434/api/generate")
            .json(&serde_json::json!({ "model": model, "keep_alive": 0 }))
            .send();
    }

    if let Some(child) = state.child.lock().unwrap().take() {
        let _ = Command::new("taskkill")
            .args(["/F", "/T", "/PID", &child.id().to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }
}
```