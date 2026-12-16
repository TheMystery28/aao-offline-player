//! Exporting and importing game saves as `.aaosave` files.
//!
//! These files let users share progress or back up saves without carrying
//! the full case data.

use std::fs;
use std::io;
use std::path::Path;

use crate::downloader::manifest::{read_manifest, write_manifest};
use crate::error::AppError;
use crate::utils::format_timestamp;

use super::shared::*;

/// Look up the active plugin script names for a case in the global manifest.
pub(super) fn get_active_plugin_scripts_for_case(case_id: u32, engine_dir: &Path) -> Vec<String> {
    let manifest_path = engine_dir.join("plugins").join("manifest.json");
    if !manifest_path.exists() { return Vec::new(); }
    let text = match fs::read_to_string(&manifest_path) { Ok(t) => t, Err(_) => return Vec::new() };
    let manifest: serde_json::Value = match serde_json::from_str(&text) { Ok(v) => v, Err(_) => return Vec::new() };

    let scripts = manifest.get("scripts").and_then(|s| s.as_array()).cloned().unwrap_or_default();
    let mut active = Vec::new();
    for s in &scripts {
        if let Some(name) = s.as_str() {
            if super::is_plugin_active_for_case(&manifest, name, case_id, engine_dir) {
                active.push(name.to_string());
            }
        }
    }
    active
}

/// Export game saves for one or more cases as a `.aaosave` ZIP file.
///
/// # Arguments
///
/// * `case_ids` - IDs of the cases whose saves to include.
/// * `saves` - The complete saves JSON object from `localStorage`.
/// * `include_plugins` - Whether to export active plugins for these cases too.
/// * `dest_path` - Where to write the `.aaosave` file.
/// * `engine_dir` - Where the app keeps its data.
pub fn export_aaosave(
    case_ids: &[u32],
    saves: &serde_json::Value,
    include_plugins: bool,
    dest_path: &Path,
    engine_dir: &Path,
) -> Result<u64, AppError> {
    let file = fs::File::create(dest_path)
        .map_err(|e| format!("Failed to create .aaosave file: {}", e))?;
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);

    // Add saves.json
    let saves_bytes = serde_json::to_string_pretty(saves)
        .map_err(|e| format!("Failed to serialize saves: {}", e))?;
    zip.start_file("saves.json", options)
        .map_err(|e| format!("Failed to add saves.json to ZIP: {}", e))?;
    io::Write::write_all(&mut zip, saves_bytes.as_bytes())
        .map_err(|e| format!("Failed to write saves.json to ZIP: {}", e))?;

    // Build the metadata.json payload
    let mut cases_meta = Vec::new();
    let mut has_plugins = false;
    for &case_id in case_ids {
        let case_dir = engine_dir.join("case").join(case_id.to_string());
        let title = if let Ok(manifest) = read_manifest(&case_dir) {
            let case_has_plugins = include_plugins && !get_active_plugin_scripts_for_case(case_id, engine_dir).is_empty();
            if case_has_plugins {
                has_plugins = true;
            }
            manifest.title
        } else {
            format!("Case {}", case_id)
        };

        let save_count = saves
            .get(case_id.to_string())
            .and_then(|v| v.as_object())
            .map(|m| m.len())
            .unwrap_or(0);

        cases_meta.push(serde_json::json!({
            "id": case_id,
            "title": title,
            "save_count": save_count
        }));
    }

    let metadata = serde_json::json!({
        "version": 1,
        "export_date": format_timestamp(std::time::SystemTime::now()
            .duration_since(std::time::SystemTime::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs()),
        "cases": cases_meta,
        "has_plugins": has_plugins
    });

    let metadata_bytes = serde_json::to_string_pretty(&metadata)
        .map_err(|e| format!("Failed to serialize metadata: {}", e))?;
    zip.start_file("metadata.json", options)
        .map_err(|e| format!("Failed to add metadata.json to ZIP: {}", e))?;
    io::Write::write_all(&mut zip, metadata_bytes.as_bytes())
        .map_err(|e| format!("Failed to write metadata.json to ZIP: {}", e))?;

    // Include plugins and case_config when requested
    if include_plugins {
        let global_plugins_dir = engine_dir.join("plugins");
        for &case_id in case_ids {
            let case_dir = engine_dir.join("case").join(case_id.to_string());

            // See whether the global manifest activates any plugins for this case
            let active_plugins = get_active_plugin_scripts_for_case(case_id, engine_dir);
            if !active_plugins.is_empty() && global_plugins_dir.is_dir() {
                let prefix = format!("plugins/{}", case_id);
                // Write a minimal plugin manifest for the export
                let manifest = serde_json::json!({ "scripts": active_plugins });
                let manifest_zip_name = format!("{}/manifest.json", prefix);
                zip.start_file(&manifest_zip_name, options)
                    .map_err(|e| format!("Failed to add plugin manifest: {}", e))?;
                let manifest_json = serde_json::to_string_pretty(&manifest)
                    .map_err(|e| format!("Failed to serialize plugin manifest: {}", e))?;
                io::Write::write_all(&mut zip, manifest_json.as_bytes())
                    .map_err(|e| format!("Failed to write plugin manifest: {}", e))?;
                // Copy every active plugin script
                for script in &active_plugins {
                    let src = global_plugins_dir.join(script);
                    if src.is_file() {
                        let zip_name = format!("{}/{}", prefix, script);
                        let data = fs::read(&src).unwrap_or_default();
                        zip.start_file(&zip_name, options)
                            .map_err(|e| format!("Failed to add {}: {}", script, e))?;
                        io::Write::write_all(&mut zip, &data)
                            .map_err(|e| format!("Failed to write {}: {}", script, e))?;
                    }
                }
            }

            let config_path = case_dir.join("case_config.json");
            if config_path.is_file() {
                let data = fs::read(&config_path)
                    .map_err(|e| format!("Failed to read case_config.json: {}", e))?;
                let zip_name = format!("case_config/{}.json", case_id);
                zip.start_file(&zip_name, options)
                    .map_err(|e| format!("Failed to add {} to ZIP: {}", zip_name, e))?;
                io::Write::write_all(&mut zip, &data)
                    .map_err(|e| format!("Failed to write {} to ZIP: {}", zip_name, e))?;
            }
        }
    }

    zip.finish()
        .map_err(|e| format!("Failed to finalize .aaosave ZIP: {}", e))?;

    let meta = fs::metadata(dest_path)
        .map_err(|e| format!("Failed to get .aaosave file size: {}", e))?;
    Ok(meta.len())
}

/// Bring in game saves from a `.aaosave` ZIP file.
///
/// # Returns
///
/// An `ImportSaveResult` holding the extracted saves and metadata about any
/// plugins that were installed along the way.
pub fn import_aaosave(
    zip_path: &Path,
    engine_dir: &Path,
) -> Result<ImportSaveResult, AppError> {
    let file = fs::File::open(zip_path)
        .map_err(|e| format!("Failed to open .aaosave file: {}", e))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| format!("Invalid .aaosave file: {}", e))?;

    // saves.json is required
    let saves_text = read_zip_text(&mut archive, "saves.json")
        .map_err(|_| AppError::Other("Invalid .aaosave: missing saves.json".to_string()))?;
    let saves: serde_json::Value = serde_json::from_str(&saves_text)
        .map_err(|e| format!("Failed to parse saves.json: {}", e))?;

    // metadata.json is required
    let metadata_text = read_zip_text(&mut archive, "metadata.json")
        .map_err(|_| AppError::Other("Invalid .aaosave: missing metadata.json".to_string()))?;
    let metadata: serde_json::Value = serde_json::from_str(&metadata_text)
        .map_err(|e| format!("Failed to parse metadata.json: {}", e))?;

    // Gather plugins/ and case_config/ entries
    let mut plugin_entries: Vec<(String, Vec<u8>)> = Vec::new();
    let mut config_entries: Vec<(String, Vec<u8>)> = Vec::new();

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)
            .map_err(|e| format!("Failed to read ZIP entry {}: {}", i, e))?;
        let name = entry.name()?.to_string();
        if entry.is_dir() { continue; }

        if name.starts_with("plugins/") {
            let mut buf = Vec::new();
            io::Read::read_to_end(&mut entry, &mut buf)
                .map_err(|e| format!("Failed to read {}: {}", name, e))?;
            plugin_entries.push((name, buf));
        } else if name.starts_with("case_config/") {
            let mut buf = Vec::new();
            io::Read::read_to_end(&mut entry, &mut buf)
                .map_err(|e| format!("Failed to read {}: {}", name, e))?;
            config_entries.push((name, buf));
        }
    }

    // Unpack any plugin files
    let mut plugins_installed = Vec::new();
    for (zip_name, data) in &plugin_entries {
        // Example zip_name: "plugins/{case_id}/manifest.json"
        let parts: Vec<&str> = zip_name.splitn(3, '/').collect();
        if parts.len() < 3 { continue; }
        let case_id_str = parts[1];
        let case_id: u32 = match case_id_str.parse() {
            Ok(id) => id,
            Err(_) => continue,
        };

        let case_dir = engine_dir.join("case").join(case_id_str);
        if !case_dir.exists() { continue; }

        let dest = case_dir.join("plugins").join(parts[2]);
        if let Some(parent) = dest.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if let Err(e) = fs::write(&dest, data) {
            log::warn!("[SAVES] Failed to write {}: {}", dest.display(), e);
        }

        if !plugins_installed.contains(&case_id) {
            plugins_installed.push(case_id);
        }
    }

    // Mark the affected case manifests as having plugins
    for &case_id in &plugins_installed {
        let case_dir = engine_dir.join("case").join(case_id.to_string());
        if let Ok(mut manifest) = read_manifest(&case_dir) {
            manifest.has_plugins = true;
            if let Err(e) = write_manifest(&manifest, &case_dir) {
                log::warn!("[SAVES] Failed to write manifest: {}", e);
            }
        }
    }

    // Unpack case_config entries
    for (zip_name, data) in &config_entries {
        // Example zip_name: "case_config/{case_id}.json"
        let filename = zip_name.trim_start_matches("case_config/");
        let case_id_str = filename.trim_end_matches(".json");
        let case_dir = engine_dir.join("case").join(case_id_str);
        if case_dir.exists() {
            if let Err(e) = fs::write(case_dir.join("case_config.json"), data) {
                log::warn!("[SAVES] Failed to write case_config.json: {}", e);
            }
        }
    }

    Ok(ImportSaveResult {
        saves,
        metadata,
        plugins_installed,
    })
}
