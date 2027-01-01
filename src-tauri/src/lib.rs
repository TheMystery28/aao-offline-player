//! Entry point for the AAO Offline Player application logic.
//!
//! Sets up the Tauri application builder, configures logging, registers
//! custom URI schemes, and manages the internal asset server's lifecycle.

#[macro_use]
mod app_state;
mod collections;
mod commands;
mod config;
mod data_dir;
mod downloader;
pub mod error;
mod importer;
mod library_cache;
mod library_import;
#[cfg(test)]
mod runtime_entries;
mod server;
pub mod utils;

use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::Arc;
use tauri::Manager;

use app_state::{AppPaths, MutableConfig};
use commands::library::LibraryState;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// Initialize and run the Tauri application.
///
/// This is the main entry point for the Rust backend. It does the following:
///
/// 1.  **Logging Setup**: Configures `tauri-plugin-log` with the right targets
///     (Stdout for debug builds, files for release builds).
/// 2.  **Plugin Registration**: Loads the core plugins for shell, HTTP,
///     filesystem, and native dialog support.
/// 3.  **Custom URI Scheme**: Registers the `aao://` protocol so engine files
///     and case assets are served securely from the local filesystem.
/// 4.  **App Setup**:
///     - Resolves platform-specific paths for engine files and user data.
///     - On mobile, extracts bundled engine assets to the writable filesystem.
///     - Reads user configuration (`config.json`).
///     - Starts the background `tiny_http` localhost server (always on Android for audio, on desktop for migration).
///     - Sets up the shared `reqwest` HTTP client.
/// 5.  **State Management**: Registers `AppPaths` and `MutableConfig` with Tauri's managed state.
/// 6.  **Command Registration**: Exposes every function in the `commands` module
///     to the frontend.
///
/// # Panics
///
/// Panics when the Tauri context can't be generated or core state
/// initialization fails.
pub fn run() {
    tauri::Builder::default()
        .plugin({
            let builder = tauri_plugin_log::Builder::new();
            #[cfg(debug_assertions)]
            let builder = builder
                .level(log::LevelFilter::Debug)
                .target(tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::Stdout,
                ));
            #[cfg(not(debug_assertions))]
            let builder = builder
                .level(log::LevelFilter::Info)
                .level_for("reqwest", log::LevelFilter::Warn)
                .level_for("tauri", log::LevelFilter::Warn)
                .level_for("tao", log::LevelFilter::Warn)
                .target(tauri_plugin_log::Target::new(
                    tauri_plugin_log::TargetKind::LogDir {
                        file_name: Some("aao-offline-player".to_string()),
                    },
                ))
                .max_file_size(5 * 1024 * 1024)
                .rotation_strategy(tauri_plugin_log::RotationStrategy::KeepOne);
            builder.build()
        })
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol("aao", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            // Move owned strings out before the async block; spawn_blocking requires 'static.
            let url_path = request.uri().path().to_owned();
            let method = request.method().as_str().to_owned();
            let range = request
                .headers()
                .get("range")
                .and_then(|v| v.to_str().ok())
                .map(|s| s.to_owned());

            tauri::async_runtime::spawn(async move {
                let paths = app.state::<AppPaths>();
                let config = server::ServerConfig {
                    engine_dir: paths.engine_dir.clone(),
                    data_dir: paths.data_dir.clone(),
                };

                let url_path_log = url_path.clone();

                // serve_file does blocking disk I/O, so hand it to the blocking thread pool.
                let timeout_result = tokio::time::timeout(
                    std::time::Duration::from_secs(15),
                    tokio::task::spawn_blocking(move || {
                        server::serve_file(&config, &url_path, &method, range.as_deref())
                    }),
                )
                .await;

                let result = match timeout_result {
                    Ok(Ok(serve_res)) => serve_res,
                    Ok(Err(e)) => {
                        log::error!("File serving task panicked: {:?}", e);
                        server::ServeResult {
                            status: 500,
                            headers: vec![],
                            data: b"Internal server error".to_vec(),
                        }
                    }
                    Err(_elapsed) => {
                        log::warn!("File serving request timed out for path: {}", url_path_log);
                        server::ServeResult {
                            status: 504,
                            headers: vec![],
                            data: b"Request timeout".to_vec(),
                        }
                    }
                };

                responder.respond(server::serve_result_to_response(result));
            });
        })
        .setup(|app| {
            // Pick engine_dir and data_dir for the current platform.
            //
            // Mobile: both are app_data_dir/engine. Engine files ship inside the APK
            // and are extracted there on first launch and after updates.
            // Desktop development: engine from the source tree, data under target/debug/engine.
            // Desktop release: see data_dir::resolve.
            let (engine_dir, data_dir, library) = match locate(app) {
                Ok(found) => found,
                Err(e) => {
                    log::error!("{e}");
                    report_startup_failure(app.handle(), &e.to_string());
                    return Ok(());
                }
            };

            // Load user config from the writable data directory
            let app_config = config::load_config(&data_dir);
            log::info!("Loaded config: {:?}", app_config);

            // Android always starts the localhost server: Chromium's custom protocol
            // handler (shouldInterceptRequest) mangles Range responses for media,
            // so <audio> elements have to load over real HTTP.
            // See: https://issues.chromium.org/issues/40739128
            // Desktop starts it only while migration is still incomplete.
            let needs_server = if cfg!(target_os = "android") {
                true
            } else {
                !app_config.migration_complete
            };
            let localhost_server = if !needs_server {
                log::debug!("Localhost server not needed — skipping startup");
                None
            } else {
                match server::start_server(server::ServerConfig {
                    engine_dir: engine_dir.clone(),
                    data_dir: data_dir.clone(),
                }) {
                    Ok(ms) => {
                        log::info!("Localhost server started on port {}", ms.port());
                        // Write the port file so the JS migration script can locate the server URL.
                        let port_file = data_dir.join(".server_port");
                        let _ = fs::write(&port_file, ms.port().to_string());
                        Some(ms)
                    }
                    Err(e) => {
                        log::warn!("Localhost server failed to start: {}", e);
                        None
                    }
                }
            };

            let server_port = localhost_server.as_ref().map_or(0, |ms| ms.port());

            log::info!("Engine directory: {}", engine_dir.display());
            log::info!("Data directory: {}", data_dir.display());

            // Shared HTTP client that reuses a connection pool across download commands
            let http_client = reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(30))
                .pool_max_idle_per_host(10)
                .build()
                .unwrap_or_default();

            let removed_parts = downloader::cleanup::remove_part_files(&data_dir);
            if removed_parts > 0 {
                log::info!("Removed {} leftover .part file(s)", removed_parts);
            }

            let dedup_index = match downloader::dedup::DedupIndex::open(&data_dir) {
                Ok(idx) => {
                    log::info!("Dedup index opened");
                    Some(Arc::new(idx))
                }
                Err(e) => {
                    log::warn!("Dedup index unavailable (dedup disabled): {}", e);
                    None
                }
            };

            // Store immutable paths; no lock is needed because Tauri wraps them in Arc
            app.manage(AppPaths {
                server_port,
                localhost_server,
                engine_dir,
                data_dir,
                cancellation: downloader::cancel::Cancellation::new(),
                http_client,
                dedup_index,
                storage_cache: config::StorageCache::new(),
            });
            app.manage(library);
            // Store mutable config, locked only by settings commands
            app.manage(MutableConfig(Mutex::new(app_config)));

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // game commands
            commands::game::open_game,
            commands::game::get_server_url,
            commands::game::get_localhost_server_url,
            commands::game::debug_check_file,
            // download commands
            commands::download::fetch_case_info,
            commands::download::download_case,
            commands::download::download_sequence,
            commands::download::update_case,
            commands::download::retry_failed_assets,
            commands::download::cancel_download,
            // case commands
            commands::cases::list_cases,
            commands::cases::get_case_manifest,
            commands::cases::get_missing_assets,
            commands::cases::delete_case,
            // save commands
            commands::saves::backup_saves,
            commands::saves::backup_engine_config,
            // library location commands
            commands::library::get_library_status,
            commands::library::dismiss_library_offer,
            commands::library::import_library,
            commands::saves::load_saves_backup,
            commands::saves::read_saves_for_export,
            commands::saves::find_latest_save,
            // collection commands
            commands::collections::list_collections,
            commands::collections::create_collection,
            commands::collections::update_collection,
            commands::collections::delete_collection,
            commands::collections::get_collection,
            commands::collections::add_to_collection,
            // settings commands
            commands::settings::get_settings,
            commands::settings::save_settings,
            commands::settings::get_storage_info,
            commands::settings::optimize_storage,
            commands::settings::open_data_dir,
            // dialog commands
            commands::dialogs::pick_folder,
            commands::dialogs::pick_library_folder,
            commands::dialogs::pick_import_file,
            commands::dialogs::pick_export_file,
            commands::dialogs::pick_export_plugin_file,
            commands::dialogs::pick_export_save_file,
            // import commands
            commands::import::import_case,
            commands::import::import_save,
            commands::import::download_from_url,
            commands::import::delete_temp_file,
            // export commands
            commands::export::export_case,
            commands::export::export_sequence,
            commands::export::export_collection,
            commands::export::export_save,
            // plugin commands
            commands::plugins::import_plugin,
            commands::plugins::import_aaoplug_global,
            commands::plugins::attach_plugin_code,
            commands::plugins::attach_global_plugin_code,
            commands::plugins::list_plugins,
            commands::plugins::remove_plugin,
            commands::plugins::toggle_plugin,
            commands::plugins::list_global_plugins,
            commands::plugins::remove_global_plugin,
            commands::plugins::toggle_global_plugin,
            commands::plugins::toggle_plugin_for_scope,
            commands::plugins::check_plugin_duplicate,
            commands::plugins::set_global_plugin_params,
            commands::plugins::get_plugin_params,
            commands::plugins::get_plugin_descriptors,
            commands::plugins::export_case_plugins,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

/// Resolve the engine and data folders, extracting the engine where the binary owns it.
fn locate(app: &tauri::App) -> Result<(PathBuf, PathBuf, LibraryState), error::AppError> {
    let path_error = |what: &str, e: tauri::Error| format!("Failed to resolve the {what}: {e}");

    if cfg!(any(target_os = "android", target_os = "ios")) {
        let dir = app
            .path()
            .app_data_dir()
            .map_err(|e| path_error("app data folder", e))?
            .join("engine");
        fs::create_dir_all(&dir)?;
        app_state::ensure_engine_files(&dir)?;
        return Ok((dir.clone(), dir, LibraryState::default()));
    }

    // SAFETY: CARGO_MANIFEST_DIR is a compile-time path, so it always has a parent
    let source_engine = PathBuf::from(env!("CARGO_MANIFEST_DIR")).parent().unwrap().join("engine");
    let resource_engine = app.path().resource_dir().map(|d| d.join("engine"));

    if cfg!(debug_assertions) {
        // Serve the source tree so edits show up without copying anything to target/.
        let data_dir = resource_engine
            .ok()
            .filter(|d| d.exists())
            .unwrap_or_else(|| source_engine.clone());
        return Ok((source_engine, data_dir, LibraryState::default()));
    }

    let resource_engine = resource_engine.map_err(|e| path_error("resource folder", e))?;
    let app_dir = app
        .path()
        .app_local_data_dir()
        .map_err(|e| path_error("local app data folder", e))?;
    let environment = data_dir::Environment {
        data_override: std::env::var("AAO_DATA_DIR").ok(),
        appimage: std::env::var_os("APPIMAGE").map(PathBuf::from),
        appdir: std::env::var_os("APPDIR").map(PathBuf::from),
        exe: std::env::current_exe()?,
        windows: cfg!(target_os = "windows"),
        resource_engine: resource_engine.clone(),
        profile_dir: app_dir.join("engine"),
    };
    let found = data_dir::resolve(&environment)?;
    if found.extract_engine {
        app_state::ensure_engine_files(&found.engine_dir).map_err(|e| {
            format!("Failed to update the engine files in {}: {e}", found.engine_dir.display())
        })?;
    }

    // Read before this launch writes its own line.
    let mut other_dirs = app
        .path()
        .app_log_dir()
        .map(|dir| data_dir::logged_data_dirs(&dir))
        .unwrap_or_default();
    // A read-only folder may still hold the library the profile copy should offer.
    other_dirs.push(resource_engine);
    other_dirs.extend(environment.appimage.as_deref().and_then(|file| {
        Some(file.parent()?.join(data_dir::APPIMAGE_DATA_DIR))
    }));

    let record_file = app_dir.join("known_libraries.json");
    let mut record = data_dir::LibraryRecord::load(&record_file);
    record.note_start(&found.data_dir, &other_dirs);
    if let Err(e) = record.save(&record_file) {
        log::warn!("Could not record the data folder: {e}");
    }

    let library = LibraryState {
        record_file: Some(record_file),
        other_dirs,
        profile_fallback: found.profile_fallback,
        lock: Mutex::new(()),
    };
    Ok((found.engine_dir, found.data_dir, library))
}

/// A release build has no console, so say why it cannot start and then exit.
fn report_startup_failure(app: &tauri::AppHandle, message: &str) {
    use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

    if let Some(window) = app.get_webview_window("main") {
        if let Err(e) = window.hide() {
            log::warn!("Could not hide the window: {e}");
        }
    }
    let handle = app.clone();
    // Non-blocking: setup runs on the main thread, where blocking_show would freeze.
    app.dialog()
        .message(message)
        .title("AAO Offline Player cannot start")
        .kind(MessageDialogKind::Error)
        .show(move |_| handle.exit(1));
}
