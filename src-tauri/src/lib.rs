mod ollama;
mod sources;
mod updater;

use ollama::{
    bootstrap_ollama, get_env_gemini_key, ollama_proxy_request, set_auto_stop,
    shutdown_ollama_async, spawn_ollama, stop_ollama, OllamaManager,
};
use sources::{open_source_file, resolve_source_file_path, save_source_file};
use tauri::{Manager, RunEvent};
use updater::scan_third_party_registries;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_process::init())
        .manage(OllamaManager::default())
        .invoke_handler(tauri::generate_handler![
            spawn_ollama,
            bootstrap_ollama,
            ollama_proxy_request,
            stop_ollama,
            set_auto_stop,
            get_env_gemini_key,
            scan_third_party_registries,
            save_source_file,
            resolve_source_file_path,
            open_source_file
        ]);

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    }

    let app = builder
        .build(tauri::generate_context!())
        .expect("error while building Quizzedlet Tauri application");

    app.run(|app_handle, event| {
        if let RunEvent::ExitRequested { .. } = event {
            let state = app_handle.state::<OllamaManager>();
            tauri::async_runtime::block_on(shutdown_ollama_async(&state));
        }
    });
}
