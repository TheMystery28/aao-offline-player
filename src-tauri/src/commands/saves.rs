//! Commands for backing up and managing game saves.
//!
//! The AAO player runs in a WebView and keeps saves in `localStorage`. This
//! module backs those saves up to local disk, restores them, and supplies
//! them during case export.

use std::fs;
use tauri::State;

use crate::app_state::AppPaths;
use crate::error::AppError;

fn read_saves_backup(data_dir: &std::path::Path) -> Result<Option<serde_json::Value>, AppError> {
    let path = data_dir.join("saves_backup.json");
    if !path.exists() {
        return Ok(None);
    }
    let json = fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read saves backup: {}", e))?;
    let value: serde_json::Value = serde_json::from_str(&json)
        .map_err(|e| format!("Failed to parse saves backup: {}", e))?;
    Ok(Some(value))
}

/// Back up game saves to a JSON file in the app data directory.
///
/// The frontend usually calls this after extracting saves from the WebView's
/// `localStorage` through a bridge.
#[tauri::command]
pub fn backup_saves(
    paths: State<'_, AppPaths>,
    saves: serde_json::Value,
) -> Result<(), AppError> {
    write_mirror(&paths.data_dir, "saves_backup.json", &saves)?;
    Ok(())
}

/// Mirror the engine's settings into the data directory so the folder carries them.
/// The engine reads the file back over the asset server when the WebView has none.
#[tauri::command]
pub fn backup_engine_config(
    paths: State<'_, AppPaths>,
    config: serde_json::Value,
) -> Result<(), AppError> {
    write_mirror(&paths.data_dir, crate::downloader::asset_paths::ENGINE_CONFIG_FILE, &config)
}

/// Read the game saves backup from the data directory.
///
/// # Returns
///
/// The saves JSON object, or `None` when there's no backup.
#[tauri::command]
pub fn load_saves_backup(
    paths: State<'_, AppPaths>,
) -> Result<Option<serde_json::Value>, AppError> {
    read_saves_backup(&paths.data_dir)
}

/// Read saves from the backup, filtered to the given case IDs.
/// Returns saves for only the requested cases, or None when there's no backup
/// or no matching saves.
#[tauri::command]
pub fn read_saves_for_export(
    paths: State<'_, AppPaths>,
    case_ids: Vec<u32>,
) -> Result<Option<serde_json::Value>, AppError> {
    let Some(all) = read_saves_backup(&paths.data_dir)? else {
        return Ok(None);
    };

    let mut filtered = serde_json::Map::new();
    for id in &case_ids {
        let key = id.to_string();
        if let Some(val) = all.get(&key) {
            filtered.insert(key, val.clone());
        }
    }
    if filtered.is_empty() {
        return Ok(None);
    }
    Ok(Some(serde_json::Value::Object(filtered)))
}

/// Find the newest game save across a set of case IDs.
///
/// # Arguments
///
/// * `case_ids` - Case IDs to search.
///
/// # Returns
///
/// A JSON object with `partId`, `saveDate`, and `saveString`, or `None`.
#[tauri::command]
pub fn find_latest_save(
    paths: State<'_, AppPaths>,
    case_ids: Vec<u32>,
) -> Result<Option<serde_json::Value>, AppError> {
    let Some(all) = read_saves_backup(&paths.data_dir)? else {
        return Ok(None);
    };

    let mut latest_ts: u64 = 0;
    let mut latest_part: Option<u32> = None;
    let mut latest_save: Option<String> = None;

    for &id in &case_ids {
        let key = id.to_string();
        if let Some(saves) = all.get(&key).and_then(|v| v.as_object()) {
            for (ts_str, save_val) in saves {
                if let Ok(ts) = ts_str.parse::<u64>() {
                    if ts > latest_ts {
                        latest_ts = ts;
                        latest_part = Some(id);
                        latest_save = save_val.as_str().map(|s| s.to_string());
                    }
                }
            }
        }
    }

    match (latest_part, latest_save) {
        (Some(part_id), Some(save_string)) => Ok(Some(serde_json::json!({
            "partId": part_id,
            "saveDate": latest_ts,
            "saveString": save_string
        }))),
        _ => Ok(None),
    }
}

/// Replace a file that mirrors WebView storage, through a temporary file so a crash
/// mid-write cannot destroy the previous copy.
fn write_mirror(data_dir: &std::path::Path, name: &str, value: &serde_json::Value) -> Result<(), AppError> {
    let json = serde_json::to_string(value)
        .map_err(|e| format!("Failed to serialize {name}: {e}"))?;
    crate::utils::write_atomic(&data_dir.join(name), json.as_bytes())
        .map_err(|e| format!("Failed to write {name}: {e}"))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mirrored_files_are_replaced_whole() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("saves_backup.json");
        fs::write(&path, "previous").unwrap();
        // A folder where the temporary file goes makes the write fail part way.
        fs::create_dir(dir.path().join("saves_backup.json.tmp")).unwrap();
        assert!(write_mirror(dir.path(), "saves_backup.json", &serde_json::json!({"1": {}})).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "previous");

        fs::remove_dir(dir.path().join("saves_backup.json.tmp")).unwrap();
        write_mirror(dir.path(), "saves_backup.json", &serde_json::json!({"1": {}})).unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "{\"1\":{}}");
    }
}
