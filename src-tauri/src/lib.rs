mod ollama;
mod updater;

use ollama::{bootstrap_ollama, set_auto_stop, shutdown_ollama_async, OllamaManager};
use tauri::{Manager, RunEvent};
use updater::scan_third_party_registries;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default()
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_process::init())
        .manage(OllamaManager::default())
        .invoke_handler(tauri::generate_handler![
            bootstrap_ollama,
            set_auto_stop,
            scan_third_party_registries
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
