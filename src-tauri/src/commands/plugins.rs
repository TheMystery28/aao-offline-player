//! Commands that manage AAO player plugins.
//!
//! Plugins are custom JavaScript files that extend the engine. Their scope
//! can be a specific case, a collection, or global.

use std::fs;
use tauri::State;

use crate::app_state::AppPaths;
use crate::error::AppError;
use crate::importer;

/// Import a `.aaoplug` file and associate it with specific cases.
///
/// # Arguments
///
/// * `source_path` - Path to the `.aaoplug` file.
/// * `target_case_ids` - Case IDs where this plugin should be active.
/// * `origin` - Where the plugin came from, such as "case" or "global".
#[tauri::command]
pub async fn import_plugin(
    paths: State<'_, AppPaths>,
    source_path: String,
    target_case_ids: Vec<u32>,
    origin: Option<String>,
) -> Result<Vec<u32>, AppError> {
    let data_dir = paths.data_dir.clone();
    let client = paths.http_client.clone();
    let path = std::path::PathBuf::from(&source_path);
    let origin = origin.unwrap_or_else(|| "case".to_string());
    Ok(importer::import_aaoplug(&path, &target_case_ids, &data_dir, &client, &origin).await?)
}

/// Import a .aaoplug ZIP as a global plugin. Backward-compatible wrapper around import_plugin.
#[tauri::command]
pub async fn import_aaoplug_global(
    paths: State<'_, AppPaths>,
    source_path: String,
) -> Result<Vec<u32>, AppError> {
    let data_dir = paths.data_dir.clone();
    let client = paths.http_client.clone();
    let path = std::path::PathBuf::from(&source_path);
    Ok(importer::import_aaoplug(&path, &[], &data_dir, &client, "global").await?)
}

/// Attach raw plugin JS code with scope-based activation.
#[tauri::command]
pub async fn attach_plugin_code(
    paths: State<'_, AppPaths>,
    code: String,
    filename: String,
    target_case_ids: Vec<u32>,
    origin: Option<String>,
) -> Result<Vec<u32>, AppError> {
    let data_dir = paths.data_dir.clone();
    let client = paths.http_client.clone();
    let origin = origin.unwrap_or_else(|| if target_case_ids.is_empty() { "global".to_string() } else { "case".to_string() });
    Ok(importer::attach_plugin_code(&code, &filename, &target_case_ids, &data_dir, &client, &origin).await?)
}

/// Attach raw plugin code as a global plugin. Backward-compatible wrapper around attach_plugin_code.
#[tauri::command]
pub async fn attach_global_plugin_code(
    paths: State<'_, AppPaths>,
    code: String,
    filename: String,
) -> Result<Vec<u32>, AppError> {
    let data_dir = paths.data_dir.clone();
    let client = paths.http_client.clone();
    Ok(importer::attach_plugin_code(&code, &filename, &[], &data_dir, &client, "global").await?)
}

/// List every plugin active for one case.
///
/// Includes case-specific plugins plus any global plugins that apply to the case.
#[tauri::command]
pub fn list_plugins(
    paths: State<'_, AppPaths>,
    case_id: u32,
) -> Result<serde_json::Value, AppError> {
    let data_dir = &paths.data_dir;
    Ok(importer::list_plugins(case_id, data_dir)?)
}

/// Unlink a plugin from a case.
///
/// When no other case or global scope uses the plugin, its file and assets
/// are deleted from disk.
#[tauri::command]
pub fn remove_plugin(
    paths: State<'_, AppPaths>,
    case_id: u32,
    filename: String,
) -> Result<(), AppError> {
    let data_dir = &paths.data_dir;
    Ok(importer::remove_plugin(case_id, &filename, data_dir)?)
}

/// Toggle a plugin for a case. Backward-compatible wrapper around toggle_plugin_for_scope.
#[tauri::command]
pub fn toggle_plugin(
    paths: State<'_, AppPaths>,
    case_id: u32,
    filename: String,
    enabled: bool,
) -> Result<(), AppError> {
    let data_dir = &paths.data_dir;
    Ok(importer::toggle_plugin(case_id, &filename, enabled, data_dir)?)
}

/// List every plugin registered in the global plugin manifest.
#[tauri::command]
pub fn list_global_plugins(
    paths: State<'_, AppPaths>,
) -> Result<serde_json::Value, AppError> {
    let data_dir = &paths.data_dir;
    Ok(importer::list_global_plugins(data_dir)?)
}

/// Remove a global plugin and all of its associations.
///
/// Deletes the plugin file and its assets, then drops the entry from the
/// global manifest.
#[tauri::command]
pub fn remove_global_plugin(
    paths: State<'_, AppPaths>,
    filename: String,
) -> Result<(), AppError> {
    let data_dir = &paths.data_dir;
    importer::remove_global_plugin_from_manifest(&filename, data_dir)?;
    let plugins_dir = data_dir.join("plugins");
    importer::delete_plugin_assets(&filename, &plugins_dir);
    let _ = fs::remove_file(plugins_dir.join(&filename));
    Ok(())
}

/// Toggle a global plugin. Backward-compatible wrapper that sets scope.all.
#[tauri::command]
pub fn toggle_global_plugin(
    paths: State<'_, AppPaths>,
    filename: String,
    enabled: bool,
) -> Result<(), AppError> {
    let data_dir = &paths.data_dir;
    Ok(importer::toggle_plugin_for_scope(&filename, "global", "", enabled, data_dir)?)
}

/// Toggle a plugin within a given scope.
#[tauri::command]
pub fn toggle_plugin_for_scope(
    paths: State<'_, AppPaths>,
    filename: String,
    scope_type: String,
    scope_key: String,
    enabled: bool,
) -> Result<(), AppError> {
    let data_dir = &paths.data_dir;
    Ok(importer::toggle_plugin_for_scope(&filename, &scope_type, &scope_key, enabled, data_dir)?)
}

/// Look for duplicate plugin code.
#[tauri::command]
pub fn check_plugin_duplicate(
    paths: State<'_, AppPaths>,
    code: String,
) -> Result<Vec<importer::DuplicateMatch>, AppError> {
    let data_dir = &paths.data_dir;
    Ok(importer::check_plugin_duplicate(&code, data_dir))
}

/// Set plugin params at a specific cascade level.
#[tauri::command]
pub fn set_global_plugin_params(
    paths: State<'_, AppPaths>,
    filename: String,
    level: String,
    key: String,
    params: serde_json::Value,
) -> Result<(), AppError> {
    let data_dir = &paths.data_dir;
    Ok(importer::set_global_plugin_params(&filename, &level, &key, &params, data_dir)?)
}

/// Get every param override for a plugin.
#[tauri::command]
pub fn get_plugin_params(
    paths: State<'_, AppPaths>,
    filename: String,
) -> Result<serde_json::Value, AppError> {
    Ok(importer::get_plugin_params(&filename, &paths.data_dir)?)
}

/// Get a plugin's param descriptors.
#[tauri::command]
pub fn get_plugin_descriptors(
    paths: State<'_, AppPaths>,
    filename: String,
) -> Result<serde_json::Value, AppError> {
    Ok(importer::get_plugin_descriptors(&filename, &paths.data_dir)?)
}

/// Export a case's plugins into a .aaoplug file.
#[tauri::command]
pub async fn export_case_plugins(
    paths: State<'_, AppPaths>,
    case_id: u32,
    dest_path: String,
) -> Result<u64, AppError> {
    let data_dir = paths.data_dir.clone();
    let path = std::path::PathBuf::from(&dest_path);
    Ok(tokio::task::spawn_blocking(move || {
        importer::export_case_plugins(case_id, &path, &data_dir)
    }).await.map_err(|e| format!("Export task failed: {}", e))??)
}
