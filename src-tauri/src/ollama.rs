use serde::{Deserialize, Serialize};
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
    #[serde(default)]
    models: Vec<ModelEntry>,
}

#[derive(Deserialize)]
struct ModelEntry {
    name: String,
    #[serde(default)]
    size: Option<u64>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct InstalledModelInfo {
    pub name: String,
    pub size: Option<u64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnOllamaResult {
    pub status: String,
    pub managed_by_us: bool,
    pub endpoint: String,
    pub models: Vec<String>,
    pub model_details: Vec<InstalledModelInfo>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyHttpResponse {
    pub status: u16,
    pub ok: bool,
    pub body: String,
}

/// Validates that an Ollama endpoint is strictly http(s) targeting localhost or a private LAN host
/// (blocks cloud metadata IPs like 169.254.169.254 and non-HTTP schemes).
fn validate_ollama_endpoint(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    let parsed = reqwest::Url::parse(trimmed)
        .map_err(|_| format!("Invalid Ollama endpoint URL: {trimmed}"))?;

    match parsed.scheme() {
        "http" | "https" => {}
        other => return Err(format!("Unsupported URL scheme '{other}' for Ollama endpoint.")),
    }

    let host = parsed
        .host_str()
        .ok_or_else(|| "Ollama endpoint URL must include a host.".to_string())?
        .to_ascii_lowercase();

    if host == "169.254.169.254" || host == "metadata.google.internal" {
        return Err("Blocked metadata host for Ollama endpoint.".to_string());
    }

    let is_local = host == "localhost"
        || host == "127.0.0.1"
        || host == "::1"
        || host == "[::1]"
        || host.ends_with(".local")
        || host.starts_with("192.168.")
        || host.starts_with("10.")
        || is_rfc1918_172(&host);

    if !is_local {
        return Err(format!(
            "Ollama proxy only allows localhost or private LAN hosts (received '{host}')."
        ));
    }

    Ok(trimmed.to_string())
}

fn is_rfc1918_172(host: &str) -> bool {
    let parts: Vec<&str> = host.split('.').collect();
    if parts.len() != 4 || parts[0] != "172" {
        return false;
    }
    matches!(parts[1].parse::<u8>(), Ok(16..=31))
}

fn validate_ollama_path(path: &str) -> Result<String, String> {
    let trimmed = path.trim();
    if !trimmed.starts_with("/api/") && !trimmed.starts_with("/v1/") {
        return Err(format!(
            "Ollama proxy path must start with /api/ or /v1/ (received '{trimmed}')."
        ));
    }
    if trimmed.contains("..") || trimmed.contains('\r') || trimmed.contains('\n') {
        return Err("Invalid characters in Ollama proxy path.".to_string());
    }
    Ok(trimmed.to_string())
}

#[cfg(not(target_os = "android"))]
fn is_loopback_endpoint(base: &str) -> bool {
    if let Ok(parsed) = reqwest::Url::parse(base) {
        if let Some(host) = parsed.host_str() {
            let h = host.to_ascii_lowercase();
            return h == "localhost" || h == "127.0.0.1" || h == "::1" || h == "[::1]";
        }
    }
    false
}

#[cfg(target_os = "windows")]
fn find_ollama_binary() -> PathBuf {
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let user_path = PathBuf::from(local_app_data)
            .join("Programs")
            .join("Ollama")
            .join("ollama.exe");
        if user_path.exists() {
            return user_path;
        }
    }
    let system_path = PathBuf::from(r"C:\Program Files\Ollama\ollama.exe");
    if system_path.exists() {
        return system_path;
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
    let mut cmd = Command::new(&bin);
    cmd.arg("serve");
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd.spawn().map_err(|e| {
        format!(
            "Could not start local Ollama daemon ({}): {e}. Ensure Ollama is installed.",
            bin.display()
        )
    })
}

async fn fetch_installed_models(
    client: &reqwest::Client,
    base: &str,
) -> Result<Vec<InstalledModelInfo>, String> {
    let tags_url = format!("{base}/api/tags");
    let resp = client
        .get(&tags_url)
        .send()
        .await
        .map_err(|e| format!("Failed to reach {tags_url}: {e}"))?;

    if !resp.status().is_success() {
        return Err(format!("Ollama returned HTTP {} on /api/tags", resp.status()));
    }

    let parsed: TagsResponse = resp
        .json()
        .await
        .map_err(|e| format!("Invalid /api/tags JSON from Ollama: {e}"))?;

    Ok(parsed
        .models
        .into_iter()
        .map(|m| InstalledModelInfo {
            name: m.name,
            size: m.size,
        })
        .collect())
}

async fn spawn_ollama_inner(
    app: &AppHandle,
    state: &OllamaManager,
    endpoint_override: Option<String>,
) -> Result<SpawnOllamaResult, String> {
    let raw_base = endpoint_override
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| state.base_url.lock().unwrap().clone());
    let base = validate_ollama_endpoint(&raw_base)?;
    *state.base_url.lock().unwrap() = base.clone();

    let probe_client = reqwest::Client::builder()
        .timeout(Duration::from_millis(1200))
        .build()
        .map_err(|e| e.to_string())?;

    if let Ok(details) = fetch_installed_models(&probe_client, &base).await {
        let managed = *state.managed_by_us.lock().unwrap();
        let names = details.iter().map(|m| m.name.clone()).collect();
        let _ = app.emit("ollama-status", "Ready");
        return Ok(SpawnOllamaResult {
            status: "ready".into(),
            managed_by_us: managed,
            endpoint: base,
            models: names,
            model_details: details,
        });
    }

    #[cfg(target_os = "android")]
    {
        return Err(
            "No LAN Ollama host reachable from Android. Configure your desktop LAN URL or switch to Cloud Gemini 4."
                .into(),
        );
    }

    #[cfg(not(target_os = "android"))]
    {
        if !is_loopback_endpoint(&base) {
            return Err(format!(
                "LAN Ollama host {base} is unreachable. Ensure Ollama is running with OLLAMA_HOST=0.0.0.0 on the host machine."
            ));
        }

        let _ = app.emit("ollama-status", "Starting local Ollama daemon...");
        let child = spawn_ollama_daemon()?;
        *state.child.lock().unwrap() = Some(child);
        *state.managed_by_us.lock().unwrap() = true;

        for _ in 0..32 {
            tokio::time::sleep(Duration::from_millis(250)).await;
            if let Ok(details) = fetch_installed_models(&probe_client, &base).await {
                let names = details.iter().map(|m| m.name.clone()).collect();
                let _ = app.emit("ollama-status", "Ready");
                return Ok(SpawnOllamaResult {
                    status: "ready".into(),
                    managed_by_us: true,
                    endpoint: base,
                    models: names,
                    model_details: details,
                });
            }
        }

        Err("Ollama server failed to respond on localhost within 8 seconds.".into())
    }
}

/// Probes the Ollama endpoint and, if unreachable on localhost on desktop,
/// silently spawns `ollama serve` with `CREATE_NO_WINDOW = 0x08000000` on Windows.
#[tauri::command]
pub async fn spawn_ollama(
    app: AppHandle,
    state: State<'_, OllamaManager>,
    endpoint_override: Option<String>,
) -> Result<SpawnOllamaResult, String> {
    spawn_ollama_inner(&app, &state, endpoint_override).await
}

/// Proxies HTTP requests to the local/LAN Ollama daemon directly from Rust,
/// completely bypassing WebView2 CORS restrictions.
#[tauri::command]
pub async fn ollama_proxy_request(
    state: State<'_, OllamaManager>,
    endpoint: Option<String>,
    path: String,
    method: String,
    body: Option<serde_json::Value>,
    timeout_secs: Option<u64>,
) -> Result<ProxyHttpResponse, String> {
    let raw_base = endpoint
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| state.base_url.lock().unwrap().clone());
    let base = validate_ollama_endpoint(&raw_base)?;
    let clean_path = validate_ollama_path(&path)?;
    let url = format!("{base}{clean_path}");

    let timeout = Duration::from_secs(timeout_secs.unwrap_or(300).clamp(2, 900));
    let client = reqwest::Client::builder()
        .timeout(timeout)
        .build()
        .map_err(|e| e.to_string())?;

    let req_builder = match method.to_ascii_uppercase().as_str() {
        "GET" => client.get(&url),
        "POST" => {
            let mut b = client.post(&url);
            if let Some(json_body) = body {
                b = b.json(&json_body);
            }
            b
        }
        other => return Err(format!("Unsupported HTTP method for Ollama proxy: {other}")),
    };

    let resp = req_builder
        .send()
        .await
        .map_err(|e| format!("Ollama proxy request to {url} failed: {e}"))?;

    let status_code = resp.status().as_u16();
    let ok = resp.status().is_success();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("Failed reading Ollama response body: {e}"))?;

    Ok(ProxyHttpResponse {
        status: status_code,
        ok,
        body: text,
    })
}

/// End-to-end zero-touch bootstrap: ensures Ollama is running (silently spawning on Windows),
/// pulls `target_model` if missing, and pre-warms it into GPU VRAM.
#[tauri::command]
pub async fn bootstrap_ollama(
    app: AppHandle,
    state: State<'_, OllamaManager>,
    target_model: String,
    endpoint_override: Option<String>,
) -> Result<SpawnOllamaResult, String> {
    let mut spawn_res = spawn_ollama_inner(&app, &state, endpoint_override).await?;
    let base = spawn_res.endpoint.clone();

    let installed = spawn_res
        .models
        .iter()
        .any(|m| m == &target_model || m.starts_with(&format!("{target_model}:")));

    let long_client = reqwest::Client::builder()
        .timeout(Duration::from_secs(900))
        .build()
        .map_err(|e| e.to_string())?;

    if !installed {
        let _ = app.emit("ollama-status", format!("Downloading {target_model}..."));
        let mut resp = long_client
            .post(format!("{base}/api/pull"))
            .json(&serde_json::json!({ "name": target_model, "stream": true }))
            .send()
            .await
            .map_err(|e| format!("Model pull request failed: {e}"))?;

        if !resp.status().is_success() {
            return Err(format!(
                "Ollama rejected model pull for {target_model} (HTTP {})",
                resp.status()
            ));
        }

        while let Some(chunk) = resp.chunk().await.map_err(|e| e.to_string())? {
            let text = String::from_utf8_lossy(&chunk);
            let _ = app.emit("ollama-pull-progress", text.to_string());
        }

        if let Ok(updated_details) = fetch_installed_models(&long_client, &base).await {
            spawn_res.models = updated_details.iter().map(|m| m.name.clone()).collect();
            spawn_res.model_details = updated_details;
        }
    }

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
    Ok(spawn_res)
}

#[tauri::command]
pub fn set_auto_stop(state: State<'_, OllamaManager>, auto_stop: bool) {
    *state.auto_stop.lock().unwrap() = auto_stop;
}

#[tauri::command]
pub async fn stop_ollama(state: State<'_, OllamaManager>) -> Result<String, String> {
    shutdown_ollama_async(&state).await;
    Ok("stopped".into())
}

/// Reads GEMINI_API_KEY from the desktop host OS environment if present.
#[tauri::command]
pub fn get_env_gemini_key() -> Option<String> {
    std::env::var("GEMINI_API_KEY")
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty() && s != "MY_GEMINI_API_KEY")
}

pub async fn shutdown_ollama_async(state: &OllamaManager) {
    let should_stop = *state.auto_stop.lock().unwrap() && *state.managed_by_us.lock().unwrap();
    if !should_stop {
        return;
    }

    let model = state.active_model.lock().unwrap().clone();
    let base = state.base_url.lock().unwrap().clone();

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

    *state.managed_by_us.lock().unwrap() = false;
}
