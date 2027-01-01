//! Shared application state for the backend.
//!
//! This module defines the core structs that hold state shared across
//! Tauri commands and threads. It also covers the asset extraction step
//! needed on mobile platforms.

use std::path::PathBuf;
use std::sync::Arc;
use std::sync::Mutex;

use crate::config;
use crate::downloader::cancel::Cancellation;
use crate::downloader::dedup::DedupIndex;

// Engine files embedded at compile time by build.rs through include_bytes!.
// Mobile and Windows extract them next to the user's data. On Android this also
// avoids Tauri's fs plugin, which corrupts binary data.
include!(concat!(env!("OUT_DIR"), "/engine_embed.rs"));

/// Immutable state shared across the application.
///
/// Created once during app initialization and handed to every command
/// through Tauri's `State` system.
pub(crate) struct AppPaths {
    // --- Server ---
    /// Port the localhost HTTP server listens on, or 0 when it isn't running.
    /// Android always runs the server because audio needs real HTTP to work
    /// around a Chromium custom-protocol Range-request bug. On desktop it
    /// runs only during the one-time localStorage migration.
    pub(crate) server_port: u16,
    /// Handle to the localhost HTTP server. Dropping it on app exit stops the thread.
    #[allow(dead_code)]
    pub(crate) localhost_server: Option<crate::server::LocalhostServer>,
    // --- Directories ---
    /// Static engine files (JS, CSS, HTML, img, Languages), read-only on mobile.
    pub(crate) engine_dir: PathBuf,
    /// Writable data directory holding case/, defaults/, plugins/ and config.json.
    ///
    /// Matches engine_dir on Windows and mobile; see `data_dir::resolve`.
    pub(crate) data_dir: PathBuf,
    // --- Downloads ---
    /// Per-operation cancellation using a generation counter. Each operation
    /// snapshots the current generation when it starts and checks it for every asset.
    pub(crate) cancellation: Cancellation,
    /// Shared HTTP client that reuses one connection pool across all download commands.
    pub(crate) http_client: reqwest::Client,
    /// One shared dedup index. `None` means the index is unavailable, so dedup is disabled (non-fatal).
    pub(crate) dedup_index: Option<Arc<DedupIndex>>,
    /// Time-to-live cache for storage-info scans (see config::StorageCache).
    pub(crate) storage_cache: crate::config::StorageCache,
}

/// Mutable application configuration shared across commands.
///
/// Wraps `AppConfig` in a `Mutex` so any thread or command can modify it safely.
pub(crate) struct MutableConfig(pub(crate) Mutex<config::AppConfig>);

const ENGINE_VERSION_FILE: &str = ".engine_version";

/// Write the embedded engine into `dest` unless it already holds this version. Used where
/// the binary is the source of the engine: mobile, and Windows so that replacing only the
/// executable is a complete update.
pub(crate) fn ensure_engine_files(dest: &std::path::Path) -> Result<(), crate::error::AppError> {
    let version_path = dest.join(ENGINE_VERSION_FILE);
    if let Ok(current) = std::fs::read_to_string(&version_path) {
        if current.trim() == EMBEDDED_ENGINE_VERSION {
            return Ok(());
        }
    }
    extract_engine_files(dest)?;
    std::fs::write(&version_path, EMBEDDED_ENGINE_VERSION)
        .map_err(|e| format!("Failed to write engine version marker: {}", e))?;
    Ok(())
}

/// Extract engine assets from the embedded binary data onto disk.
///
/// Android's Asset Manager can be slow and sometimes corrupts binary files
/// when read through certain plugins. To avoid that, the core engine assets
/// (HTML, JS, CSS, images) are embedded directly in the executable at compile
/// time. The first run extracts them to the app's writable data directory.
///
/// # Errors
///
/// Returns an error if writing any file to the destination fails.
pub(crate) fn extract_engine_files(dest: &std::path::Path) -> Result<(), crate::error::AppError> {
    log::info!(
        "Extracting {} engine files to {}...",
        EMBEDDED_ENGINE_FILES.len(),
        dest.display()
    );

    for (name, data) in EMBEDDED_ENGINE_FILES {
        let dest_path = dest.join(name);
        if let Some(parent) = dest_path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create directory for '{}': {}", name, e))?;
        }
        std::fs::write(&dest_path, data)
            .map_err(|e| format!("Failed to write '{}': {}", name, e))?;
    }

    log::info!("Engine files extracted successfully");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ensure_engine_files_refreshes_stale_engine_and_preserves_runtime_data() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path();
        std::fs::create_dir_all(dest.join("Javascript")).unwrap();
        std::fs::write(dest.join("player.html"), "stale player").unwrap();
        std::fs::write(dest.join("Javascript/sound-howler.js"), "stale sound").unwrap();
        std::fs::write(dest.join(".engine_version"), "old-version").unwrap();
        std::fs::create_dir_all(dest.join("case/42")).unwrap();
        std::fs::write(dest.join("case/42/trial_data.json"), "{\"keep\":true}").unwrap();
        std::fs::create_dir_all(dest.join("defaults/music")).unwrap();
        std::fs::write(dest.join("defaults/music/song.mp3"), b"audio").unwrap();
        std::fs::write(dest.join("config.json"), "{\"language\":\"en\"}").unwrap();

        ensure_engine_files(dest).unwrap();

        let embedded_player = EMBEDDED_ENGINE_FILES
            .iter()
            .find(|(name, _)| *name == "player.html")
            .map(|(_, data)| *data)
            .expect("embedded engine must include player.html");
        let embedded_howler = EMBEDDED_ENGINE_FILES
            .iter()
            .find(|(name, _)| *name == "Javascript/sound-howler.js")
            .map(|(_, data)| *data)
            .expect("embedded engine must include sound-howler.js");

        assert_eq!(std::fs::read(dest.join("player.html")).unwrap(), embedded_player);
        assert_eq!(std::fs::read(dest.join("Javascript/sound-howler.js")).unwrap(), embedded_howler);
        assert_eq!(
            std::fs::read_to_string(dest.join(".engine_version")).unwrap(),
            EMBEDDED_ENGINE_VERSION
        );
        assert_eq!(
            std::fs::read_to_string(dest.join("case/42/trial_data.json")).unwrap(),
            "{\"keep\":true}"
        );
        assert_eq!(std::fs::read(dest.join("defaults/music/song.mp3")).unwrap(), b"audio");
        assert_eq!(
            std::fs::read_to_string(dest.join("config.json")).unwrap(),
            "{\"language\":\"en\"}"
        );
    }

    #[test]
    fn ensure_engine_files_refreshes_engine_without_version_marker() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path();
        std::fs::create_dir_all(dest.join("Javascript")).unwrap();
        std::fs::write(dest.join("player.html"), "stale player").unwrap();
        std::fs::write(dest.join("Javascript/sound-howler.js"), "stale sound").unwrap();
        std::fs::create_dir_all(dest.join("case/7")).unwrap();
        std::fs::write(dest.join("case/7/trial_data.json"), "{}").unwrap();

        ensure_engine_files(dest).unwrap();

        let embedded_player = EMBEDDED_ENGINE_FILES
            .iter()
            .find(|(name, _)| *name == "player.html")
            .map(|(_, data)| *data)
            .expect("embedded engine must include player.html");
        let embedded_howler = EMBEDDED_ENGINE_FILES
            .iter()
            .find(|(name, _)| *name == "Javascript/sound-howler.js")
            .map(|(_, data)| *data)
            .expect("embedded engine must include sound-howler.js");

        assert_eq!(std::fs::read(dest.join("player.html")).unwrap(), embedded_player);
        assert_eq!(std::fs::read(dest.join("Javascript/sound-howler.js")).unwrap(), embedded_howler);
        assert_eq!(
            std::fs::read_to_string(dest.join(".engine_version")).unwrap(),
            EMBEDDED_ENGINE_VERSION
        );
        assert_eq!(std::fs::read_to_string(dest.join("case/7/trial_data.json")).unwrap(), "{}");
    }

    #[test]
    fn ensure_engine_files_is_idempotent_for_current_version() {
        let dir = tempfile::tempdir().unwrap();
        let dest = dir.path();
        ensure_engine_files(dest).unwrap();
        let marker = std::fs::read_to_string(dest.join(".engine_version")).unwrap();
        ensure_engine_files(dest).unwrap();
        assert_eq!(marker, EMBEDDED_ENGINE_VERSION);
        assert_eq!(
            std::fs::read_to_string(dest.join(".engine_version")).unwrap(),
            marker
        );
    }
}
