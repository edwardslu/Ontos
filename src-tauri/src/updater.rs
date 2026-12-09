use serde::{Deserialize, Serialize};
use std::time::Duration;

#[derive(Serialize, Deserialize)]
pub struct UpstreamCheckResult {
    pub id: String,
    pub name: String,
    pub latest_version: Option<String>,
    pub release_url: String,
    pub reachable: bool,
}

#[tauri::command]
pub async fn scan_third_party_registries() -> Result<Vec<UpstreamCheckResult>, String> {
    let client = reqwest::Client::builder()
        .user_agent("Quizzedlet-SelfUpdater/2.6.0")
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(|e| e.to_string())?;

    let mut results = Vec::new();

    // 1. Ollama GitHub Releases
    let ollama_resp = client
        .get("https://api.github.com/repos/ollama/ollama/releases/latest")
        .send()
        .await;
    match ollama_resp {
        Ok(resp) if resp.status().is_success() => {
            let body: serde_json::Value = resp.json().await.unwrap_or_default();
            results.push(UpstreamCheckResult {
                id: "ollama".into(),
                name: "Ollama Runtime".into(),
                latest_version: body["tag_name"].as_str().map(|s| s.trim_start_matches('v').to_string()),
                release_url: "https://github.com/ollama/ollama/releases/latest".into(),
                reachable: true,
            });
        }
        _ => results.push(UpstreamCheckResult {
            id: "ollama".into(),
            name: "Ollama Runtime".into(),
            latest_version: None,
            release_url: "https://github.com/ollama/ollama/releases/latest".into(),
            reachable: false,
        }),
    }

    // 2. @google/genai npm Registry
    let genai_resp = client
        .get("https://registry.npmjs.org/@google/genai/latest")
        .send()
        .await;
    match genai_resp {
        Ok(resp) if resp.status().is_success() => {
            let body: serde_json::Value = resp.json().await.unwrap_or_default();
            results.push(UpstreamCheckResult {
                id: "google-genai".into(),
                name: "@google/genai SDK".into(),
                latest_version: body["version"].as_str().map(String::from),
                release_url: "https://www.npmjs.com/package/@google/genai".into(),
                reachable: true,
            });
        }
        _ => results.push(UpstreamCheckResult {
            id: "google-genai".into(),
            name: "@google/genai SDK".into(),
            latest_version: None,
            release_url: "https://www.npmjs.com/package/@google/genai".into(),
            reachable: false,
        }),
    }

    // 3. Tauri v2 crates.io
    let tauri_resp = client
        .get("https://crates.io/api/v1/crates/tauri")
        .send()
        .await;
    match tauri_resp {
        Ok(resp) if resp.status().is_success() => {
            let body: serde_json::Value = resp.json().await.unwrap_or_default();
            results.push(UpstreamCheckResult {
                id: "tauri".into(),
                name: "Tauri v2 Framework".into(),
                latest_version: body["crate"]["max_stable_version"].as_str().map(String::from),
                release_url: "https://crates.io/crates/tauri".into(),
                reachable: true,
            });
        }
        _ => results.push(UpstreamCheckResult {
            id: "tauri".into(),
            name: "Tauri v2 Framework".into(),
            latest_version: None,
            release_url: "https://crates.io/crates/tauri".into(),
            reachable: false,
        }),
    }

    Ok(results)
}
