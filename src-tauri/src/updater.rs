use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpstreamCheckResult {
    pub id: String,
    pub name: String,
    pub category: String,
    pub ecosystem: String,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub source_label: String,
    pub source_url: String,
    pub reachable: bool,
    pub published_at: Option<String>,
    pub release_notes: String,
    pub api_compatibility_note: String,
}

fn sanitize_notes(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(320));
    let mut in_tag = false;
    for ch in raw.chars() {
        if ch == '<' {
            in_tag = true;
            continue;
        }
        if ch == '>' {
            in_tag = false;
            continue;
        }
        if !in_tag {
            out.push(ch);
        }
    }
    let collapsed = out.split_whitespace().collect::<Vec<_>>().join(" ");
    collapsed.chars().take(260).collect()
}

async fn check_npm(
    client: &reqwest::Client,
    id: &str,
    name: &str,
    category: &str,
    pkg: &str,
    pinned: &str,
    api_note: &str,
) -> UpstreamCheckResult {
    let api_url = format!("https://registry.npmjs.org/{pkg}/latest");
    let source_url = format!("https://www.npmjs.com/package/{pkg}");
    match client.get(&api_url).send().await {
        Ok(resp) if resp.status().is_success() => {
            let body: serde_json::Value = resp.json().await.unwrap_or_default();
            let latest = body["version"].as_str().map(String::from);
            let desc = body["description"]
                .as_str()
                .map(sanitize_notes)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("Latest stable {pkg} release on npm."));
            UpstreamCheckResult {
                id: id.into(),
                name: name.into(),
                category: category.into(),
                ecosystem: "npm".into(),
                current_version: pinned.into(),
                latest_version: latest,
                source_label: format!("npm ({pkg})"),
                source_url,
                reachable: true,
                published_at: None,
                release_notes: desc,
                api_compatibility_note: api_note.into(),
            }
        }
        _ => UpstreamCheckResult {
            id: id.into(),
            name: name.into(),
            category: category.into(),
            ecosystem: "npm".into(),
            current_version: pinned.into(),
            latest_version: None,
            source_label: format!("npm ({pkg})"),
            source_url,
            reachable: false,
            published_at: None,
            release_notes: "Upstream registry unreachable from current host.".into(),
            api_compatibility_note: api_note.into(),
        },
    }
}

async fn check_crate(
    client: &reqwest::Client,
    id: &str,
    name: &str,
    category: &str,
    crate_name: &str,
    pinned: &str,
    api_note: &str,
) -> UpstreamCheckResult {
    let api_url = format!("https://crates.io/api/v1/crates/{crate_name}");
    let source_url = format!("https://crates.io/crates/{crate_name}");
    match client.get(&api_url).send().await {
        Ok(resp) if resp.status().is_success() => {
            let body: serde_json::Value = resp.json().await.unwrap_or_default();
            let latest = body["crate"]["max_stable_version"]
                .as_str()
                .or_else(|| body["crate"]["newest_version"].as_str())
                .map(String::from);
            let published_at = body["crate"]["updated_at"].as_str().map(String::from);
            let desc = body["crate"]["description"]
                .as_str()
                .map(sanitize_notes)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| format!("Latest stable {crate_name} crate on crates.io."));
            UpstreamCheckResult {
                id: id.into(),
                name: name.into(),
                category: category.into(),
                ecosystem: "crates".into(),
                current_version: pinned.into(),
                latest_version: latest,
                source_label: format!("crates.io ({crate_name})"),
                source_url,
                reachable: true,
                published_at,
                release_notes: desc,
                api_compatibility_note: api_note.into(),
            }
        }
        _ => UpstreamCheckResult {
            id: id.into(),
            name: name.into(),
            category: category.into(),
            ecosystem: "crates".into(),
            current_version: pinned.into(),
            latest_version: None,
            source_label: format!("crates.io ({crate_name})"),
            source_url,
            reachable: false,
            published_at: None,
            release_notes: "Upstream crates.io API unreachable from current host.".into(),
            api_compatibility_note: api_note.into(),
        },
    }
}

#[tauri::command]
pub async fn scan_third_party_registries() -> Result<Vec<UpstreamCheckResult>, String> {
    let client = reqwest::Client::builder()
        .user_agent("Quizzedlet-SelfUpdater/2.6.0 (https://quizzedlet.app)")
        .timeout(Duration::from_secs(7))
        .build()
        .map_err(|e| e.to_string())?;

    // 1. Ollama GitHub Releases
    let ollama_item = match client
        .get("https://api.github.com/repos/ollama/ollama/releases/latest")
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => {
            let body: serde_json::Value = resp.json().await.unwrap_or_default();
            let latest = body["tag_name"]
                .as_str()
                .map(|s| s.trim_start_matches('v').to_string());
            let notes = body["body"]
                .as_str()
                .map(sanitize_notes)
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Latest Ollama GitHub Release.".into());
            UpstreamCheckResult {
                id: "ollama".into(),
                name: "Ollama Local Daemon & API".into(),
                category: "AI Runtime".into(),
                ecosystem: "github".into(),
                current_version: "0.40.18".into(),
                latest_version: latest,
                source_label: "GitHub Releases (ollama/ollama)".into(),
                source_url: "https://github.com/ollama/ollama/releases/latest".into(),
                reachable: true,
                published_at: body["published_at"].as_str().map(String::from),
                release_notes: notes,
                api_compatibility_note: "Verifies /api/tags, /api/pull NDJSON streaming, /api/generate keep_alive: 0 VRAM flush, and Gemma 4 JSON Schema format support.".into(),
            }
        }
        _ => UpstreamCheckResult {
            id: "ollama".into(),
            name: "Ollama Local Daemon & API".into(),
            category: "AI Runtime".into(),
            ecosystem: "github".into(),
            current_version: "0.40.18".into(),
            latest_version: None,
            source_label: "GitHub Releases (ollama/ollama)".into(),
            source_url: "https://github.com/ollama/ollama/releases/latest".into(),
            reachable: false,
            published_at: None,
            release_notes: "GitHub Releases API unreachable from current host.".into(),
            api_compatibility_note: "Verifies /api/tags, /api/pull NDJSON streaming, /api/generate keep_alive: 0 VRAM flush, and Gemma 4 JSON Schema format support.".into(),
        },
    };

    let (genai, tauri_core, tauri_updater, reqwest_crate, react_pkg, vite_pkg, tailwind_pkg) = tokio::join!(
        check_npm(
            &client,
            "google-genai",
            "@google/genai (Gemini 4 SDK)",
            "AI SDK & API",
            "@google/genai",
            "3.8.0",
            "Monitors Gemini 4 model routing, ThinkingLevel config, and structured responseSchema compatibility."
        ),
        check_crate(
            &client,
            "tauri-core",
            "Tauri v2 Core (EXE & APK)",
            "Desktop & Mobile Shell",
            "tauri",
            "2.0.0",
            "Monitors Rust #[tauri::mobile_entry_point], Windows WebView2 NSIS/MSI bundling, and Android APK packaging."
        ),
        check_crate(
            &client,
            "tauri-plugin-updater",
            "tauri-plugin-updater",
            "Desktop & Mobile Shell",
            "tauri-plugin-updater",
            "2.0.0",
            "Monitors signed Ed25519 latest.json self-update manifest format for Windows EXE updates."
        ),
        check_crate(
            &client,
            "reqwest",
            "reqwest (rustls-tls HTTP)",
            "Desktop & Mobile Shell",
            "reqwest",
            "0.12",
            "Pinned to 0.12 rustls-tls for broad Rust 1.77+ and Android NDK compatibility (0.13 renamed the rustls-tls feature)."
        ),
        check_npm(
            &client,
            "react",
            "React Runtime",
            "Frontend Runtime",
            "react",
            "19.0.1",
            "Tracks React 19 runtime stability and concurrent rendering behavior across WebView2 and Android WebView."
        ),
        check_npm(
            &client,
            "vite",
            "Vite Bundler",
            "Frontend Runtime",
            "vite",
            "8.3.0",
            "Tracks Vite 8 build output compatibility with Tauri v2 frontendDist and offline PDF.js worker assets."
        ),
        check_npm(
            &client,
            "tailwindcss",
            "Tailwind CSS v4",
            "Frontend Runtime",
            "tailwindcss",
            "4.3.3",
            "Tracks Tailwind CSS v4 Vite plugin and utility compilation stability."
        ),
    );

    Ok(vec![
        ollama_item,
        genai,
        tauri_core,
        tauri_updater,
        reqwest_crate,
        react_pkg,
        vite_pkg,
        tailwind_pkg,
    ])
}
