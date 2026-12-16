//! Commands for launching the AAO engine and managing game state.
//!
//! Builds the URLs that load the AAO player into the WebView and provides
//! diagnostics for the local files the engine uses.

use tauri::State;

use crate::app_state::{AppPaths, MutableConfig};
use crate::error::AppError;
use crate::importer;

/// Platform-dependent protocol base URL.
/// Windows/Android: WebView2 rewrites custom protocols to http://[scheme].localhost
/// macOS/iOS/Linux: WebKitGTK keeps the scheme as [scheme]://localhost
pub(crate) fn protocol_base_url() -> &'static str {
    if cfg!(any(target_os = "windows", target_os = "android")) {
        "http://aao.localhost"
    } else {
        "aao://localhost"
    }
}

/// Build the player URL for a case on the custom protocol.
///
/// With a non-zero `audio_port`, the URL gains `&audio_port={port}` so the
/// engine sends `<audio>` requests to the real localhost HTTP server instead
/// of the custom protocol. This works around a Chromium Android WebView bug
/// where `shouldInterceptRequest` mangles Range responses for media files.
pub(crate) fn build_game_url(case_id: u32, lang: &str, audio_port: u16) -> String {
    let mut url = format!(
        "{}/player.html?trial_id={}&lang={}",
        protocol_base_url(),
        case_id,
        lang
    );
    if audio_port > 0 {
        url.push_str(&format!("&audio_port={}", audio_port));
    }
    url
}

/// Return the server base URL on the custom protocol.
pub(crate) fn build_server_url() -> String {
    protocol_base_url().to_string()
}

/// Return the URL for playing a case, including the language preference.
///
/// Builds a URL on the custom `aao://` protocol (or `http://aao.localhost`)
/// that the app's internal server handles.
///
/// # Arguments
///
/// * `case_id` - ID of the case to play.
///
/// # Returns
///
/// The full URL string to load in the WebView.
#[tauri::command]
pub fn open_game(paths: State<'_, AppPaths>, config: State<'_, MutableConfig>, case_id: u32) -> Result<String, AppError> {
    let lang = config.0.lock().map_err(|e| e.to_string())?.language.clone();
    // Resolve which global plugins apply to this case and write resolved_plugins.json.
    let _ = importer::resolve_plugins_for_case(case_id, &paths.data_dir);
    Ok(build_game_url(case_id, &lang, paths.server_port))
}

/// Return the asset server's base URL on the custom protocol.
///
/// The frontend uses it to build URLs for assets that aren't tied to a specific
/// case, such as global UI images.
#[tauri::command]
pub fn get_server_url() -> Result<String, AppError> {
    Ok(build_server_url())
}

/// Return the localhost HTTP server URL.
/// On Android it's always available for audio serving.
/// On desktop it exists only during localStorage migration.
#[tauri::command]
pub fn get_localhost_server_url(paths: State<'_, AppPaths>) -> Result<String, AppError> {
    if paths.server_port == 0 {
        return Err(AppError::Other(
            "Localhost server is not running".to_string(),
        ));
    }
    Ok(format!("http://localhost:{}", paths.server_port))
}

/// Debug helper that checks whether a file exists and returns diagnostic details.
/// Debug builds get full path information; release builds return a "debug only" message.
#[tauri::command]
pub fn debug_check_file(
    paths: State<'_, AppPaths>,
    relative_path: String,
) -> Result<String, AppError> {
    if !cfg!(debug_assertions) {
        return Ok("debug_check_file is only available in debug builds".to_string());
    }
    let data_path = paths.data_dir.join(&relative_path);
    let engine_path = paths.engine_dir.join(&relative_path);
    let data_exists = data_path.exists();
    let data_is_file = data_path.is_file();
    let engine_exists = engine_path.exists();
    let engine_is_file = engine_path.is_file();
    let data_size = if data_is_file {
        std::fs::metadata(&data_path).map(|m| m.len()).unwrap_or(0)
    } else {
        0
    };
    let parent = data_path.parent().map(|p| p.to_path_buf());
    let parent_exists = parent.as_ref().map(|p| p.is_dir()).unwrap_or(false);
    let parent_contents = parent.as_ref().and_then(|p| {
        std::fs::read_dir(p).ok().map(|entries| {
            entries.flatten().take(20)
                .map(|e| format!("{}({})", e.file_name().to_string_lossy(),
                    e.metadata().map(|m| m.len()).unwrap_or(0)))
                .collect::<Vec<_>>().join(", ")
        })
    }).unwrap_or_else(|| "(cannot read parent)".to_string());

    Ok(format!(
        "relative={}\ndata_path={}\ndata_exists={}\ndata_is_file={}\ndata_size={}\nengine_path={}\nengine_exists={}\nengine_is_file={}\nparent_exists={}\nparent_contents=[{}]\ndata_dir={}\nengine_dir={}",
        relative_path,
        data_path.display(), data_exists, data_is_file, data_size,
        engine_path.display(), engine_exists, engine_is_file,
        parent_exists, parent_contents,
        paths.data_dir.display(), paths.engine_dir.display(),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_protocol_base_url() {
        let url = protocol_base_url();
        if cfg!(any(target_os = "windows", target_os = "android")) {
            assert_eq!(url, "http://aao.localhost");
        } else {
            assert_eq!(url, "aao://localhost");
        }
        assert!(!url.ends_with('/'), "Base URL must not have trailing slash");
    }

    #[test]
    fn test_build_game_url_format() {
        let url = build_game_url(69063, "en", 0);
        let expected = format!(
            "{}/player.html?trial_id=69063&lang=en",
            protocol_base_url()
        );
        assert_eq!(url, expected);
    }

    #[test]
    fn test_build_game_url_different_params() {
        let url = build_game_url(42, "fr", 0);
        assert!(url.contains("trial_id=42"));
        assert!(url.contains("lang=fr"));
        assert!(url.starts_with(protocol_base_url()));
    }

    #[test]
    fn test_build_game_url_with_audio_port() {
        let url = build_game_url(100, "en", 54321);
        assert!(url.contains("audio_port=54321"), "URL should include audio_port when port > 0");
        assert!(url.contains("trial_id=100"));
    }

    #[test]
    fn test_build_game_url_no_audio_port_when_zero() {
        let url = build_game_url(100, "en", 0);
        assert!(!url.contains("audio_port"), "URL should NOT include audio_port when port is 0");
    }

    #[test]
    fn test_build_server_url_format() {
        let url = build_server_url();
        assert_eq!(url, protocol_base_url());
        assert!(!url.ends_with('/'), "Server URL must not have trailing slash");
    }

    #[test]
    fn test_game_url_contains_expected_parts() {
        let url = build_game_url(100, "de", 0);
        assert!(url.starts_with(protocol_base_url()));
        assert!(url.contains("player.html"));
        assert!(url.contains("trial_id=100"));
        assert!(url.contains("lang=de"));
    }
}
