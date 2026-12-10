use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

fn sanitize_segment(input: &str) -> String {
    let cleaned: String = input
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' || c == ' ' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.');
    if trimmed.is_empty() {
        "source_file".to_string()
    } else {
        trimmed.to_string()
    }
}

fn sources_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let base = app
        .path()
        .app_local_data_dir()
        .map_err(|e| format!("Failed to resolve app_local_data_dir: {e}"))?;
    let dir = base.join("sources");
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create local sources directory: {e}"))?;
    Ok(dir)
}

/// Persists an uploaded study source file inside `<app_local_data_dir>/sources/`
/// so flashcard and quiz citations can open it natively without re-downloading.
#[tauri::command]
pub fn save_source_file(
    app: AppHandle,
    file_id: String,
    file_name: String,
    bytes: Vec<u8>,
) -> Result<String, String> {
    let dir = sources_dir(&app)?;
    let safe_id = sanitize_segment(&file_id);
    let safe_name = sanitize_segment(&file_name);
    let dest = dir.join(format!("{safe_id}__{safe_name}"));
    fs::write(&dest, bytes)
        .map_err(|e| format!("Failed to save source file '{}': {e}", safe_name))?;
    Ok(dest.to_string_lossy().to_string())
}

/// Looks up a previously saved source file by its `file_id` prefix inside
/// `<app_local_data_dir>/sources/`.
#[tauri::command]
pub fn resolve_source_file_path(
    app: AppHandle,
    file_id: String,
) -> Result<Option<String>, String> {
    let dir = sources_dir(&app)?;
    let prefix = format!("{}__", sanitize_segment(&file_id));
    let entries = fs::read_dir(&dir)
        .map_err(|e| format!("Failed to inspect local sources directory: {e}"))?;
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if name.starts_with(&prefix) {
            return Ok(Some(entry.path().to_string_lossy().to_string()));
        }
    }
    Ok(None)
}

/// Opens a saved source file using the user's native OS default viewer
/// (Acrobat, Edge, PowerPoint, VS Code, etc.) via `tauri-plugin-opener`.
#[tauri::command]
pub fn open_source_file(app: AppHandle, file_path: String) -> Result<(), String> {
    let path = PathBuf::from(&file_path);
    if !path.exists() {
        return Err(format!(
            "Saved source file was not found at '{}'.",
            file_path
        ));
    }
    app.opener()
        .open_path(file_path, None::<&str>)
        .map_err(|e| format!("Failed to open source file with system viewer: {e}"))
}
