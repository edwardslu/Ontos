use serde::Deserialize;
use std::path::PathBuf;
use std::process::{Child, Command};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, State};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

pub struct OllamaManager {
    pub child: Mutex<Option<Child>>,
    pub managed_by_us: Mutex<bool>,
    pub auto_stop: Mutex<bool>,
    pub active_model: Mutex<String>,
    pub base_url: Mutex<String>,
}

impl Default for OllamaManager {
    fn default() -> Self {
        Self {
            child: Mutex::new(None),
            managed_by_us: Mutex::new(false),
            auto_stop: Mutex::new(true),
            active_model: Mutex::new("gemma4:e4b".into()),
            base_url: Mutex::new("http://127.0.0.1:11434".into()),
        }
    }
}

#[derive(Deserialize)]
struct TagsResponse {
    models: Vec<ModelEntry>,
}

#[derive(Deserialize)]
struct ModelEntry {
    name: String,
}

#[cfg(target_os = "windows")]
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
    PathBuf::from("ollama")
}

#[cfg(not(target_os = "windows"))]
fn find_ollama_binary() -> PathBuf {
    PathBuf::from("ollama")
}

#[cfg(not(target_os = "android"))]
fn spawn_ollama_daemon() -> Result<Child, String> {
    let bin = find_ollama_binary();
    let mut cmd = Command::new(bin);
    cmd.arg("serve");
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn()
        .map_err(|e| format!("Could not start local Ollama daemon: {e}"))
}

#[tauri::command]
pub async fn bootstrap_ollama(
    app: AppHandle,
    state: State<'_, OllamaManager>,
    target_model: String,
    endpoint_override: Option<String>,
) -> Result<String, String> {
    let base = endpoint_override
        .unwrap_or_else(|| state.base_url.lock().unwrap().clone())
        .trim_end_matches('/')
        .to_string();
    *state.base_url.lock().unwrap() = base.clone();

    let client = reqwest::Client::builder()
        .timeout(Duration::from_millis(800))
        .build()
        .map_err(|e| e.to_string())?;

    let tags_url = format!("{base}/api/tags");

    // 1. Probe existing daemon; spawn silently on desktop if not already running
    if client.get(&tags_url).send().await.is_err() {
        #[cfg(target_os = "android")]
        {
            return Err(
                "No LAN Ollama host reachable from Android. Configure your desktop LAN URL or switch to LiteRT / Gemini Cloud."
                    .into(),
            );
        }

        #[cfg(not(target_os = "android"))]
        {
            let _ = app.emit("ollama-status", "Starting local Ollama daemon...");
            let child = spawn_ollama_daemon()?;
            *state.child.lock().unwrap() = Some(child);
            *state.managed_by_us.lock().unwrap() = true;

            let mut ready = false;
            for _ in 0..24 {
                tokio::time::sleep(Duration::from_millis(250)).await;
                if client.get(&tags_url).send().await.is_ok() {
                    ready = true;
                    break;
                }
            }
            if !ready {
                return Err("Ollama server failed to respond on port 11434 within 6 seconds".into());
            }
        }
    }

    // 2. Verify target model (e.g. gemma4:e4b); stream auto-pull if missing
    let long_client = reqwest::Client::new();
    let tags: TagsResponse = long_client
        .get(&tags_url)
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
        let _ = app.emit("ollama-status", format!("Downloading {target_model}..."));
        let mut resp = long_client
            .post(format!("{base}/api/pull"))
            .json(&serde_json::json!({ "name": target_model, "stream": true }))
            .send()
            .await
            .map_err(|e| e.to_string())?;

        while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
            let text = String::from_utf8_lossy(&chunk);
            let _ = app.emit("ollama-pull-progress", text.to_string());
        }
    }

    // 3. Pre-warm model into GPU VRAM
    let _ = app.emit("ollama-status", format!("Warming {target_model} into VRAM..."));
    let _ = long_client
        .post(format!("{base}/api/generate"))
        .json(&serde_json::json!({
            "model": target_model,
            "prompt": "",
            "keep_alive": "15m"
        }))
        .send()
        .await;

    *state.active_model.lock().unwrap() = target_model;
    let _ = app.emit("ollama-status", "Ready");
    Ok("ready".into())
}

#[tauri::command]
pub fn set_auto_stop(state: State<'_, OllamaManager>, auto_stop: bool) {
    *state.auto_stop.lock().unwrap() = auto_stop;
}

pub async fn shutdown_ollama_async(state: &OllamaManager) {
    let should_stop = *state.auto_stop.lock().unwrap() && *state.managed_by_us.lock().unwrap();
    if !should_stop {
        return;
    }

    let model = state.active_model.lock().unwrap().clone();
    let base = state.base_url.lock().unwrap().clone();

    // Flush VRAM immediately with keep_alive: 0 before terminating the process tree
    if !model.is_empty() {
        if let Ok(client) = reqwest::Client::builder()
            .timeout(Duration::from_secs(2))
            .build()
        {
            let _ = client
                .post(format!("{base}/api/generate"))
                .json(&serde_json::json!({ "model": model, "keep_alive": 0 }))
                .send()
                .await;
        }
    }

    #[cfg(target_os = "windows")]
    if let Some(child) = state.child.lock().unwrap().take() {
        let _ = Command::new("taskkill")
            .args(["/F", "/T", "/PID", &child.id().to_string()])
            .creation_flags(CREATE_NO_WINDOW)
            .status();
    }

    #[cfg(all(not(target_os = "windows"), not(target_os = "android")))]
    if let Some(mut child) = state.child.lock().unwrap().take() {
        let _ = child.kill();
    }
}
