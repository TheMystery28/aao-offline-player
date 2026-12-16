use std::fs;
use std::path::Path;

use crate::error::AppError;
use super::helpers::{hash_file, rewrite_value_recursive};
use super::index::DedupIndex;
use crate::downloader::manifest::{read_manifest, write_manifest};
use crate::downloader::paths::normalize_path;

/// Run all post-import processing for a case: register its assets in the dedup
/// index, then deduplicate case assets against the shared defaults pool.
///
/// **Every import path must call this** once a case is installed, whether it
/// came from an aaoffline folder, an .aaocase ZIP, or the download pipeline.
/// A single entry point keeps steps from being skipped (aaoffline imports used
/// to forget dedup).
///
/// The steps:
/// 1. Open the dedup index, or create it
/// 2. Register the case's assets and any new defaults in the index
/// 3. Deduplicate: swap case assets identical to shared defaults for references
///
/// Returns (dedup_count, bytes_saved). Errors are non-fatal, so an import still
/// succeeds when dedup fails.
pub fn finalize_case_import(
    case_id: u32,
    data_dir: &Path,
    index: Option<&DedupIndex>,
) -> (usize, u64) {
    // Registration and dedup both happen inside dedup_case_assets, which opens
    // the index, scans defaults, and runs the dedup.
    match dedup_case_assets(case_id, data_dir, index) {
        Ok((count, bytes)) => {
            if count > 0 {
                log::info!("[DEDUP] Case {}: {} files deduplicated, {} bytes saved", case_id, count, bytes);
            }
            (count, bytes)
        }
        Err(e) => {
            log::warn!("[DEDUP] Case {}: dedup failed (non-fatal): {}", case_id, e);
            (0, 0)
        }
    }
}

/// Dedup one case's assets against every indexed file (defaults and other cases).
/// Opens its own DedupIndex when no shared instance is passed in.
/// Meant for download and import pipelines.
pub fn dedup_case_assets(
    case_id: u32,
    data_dir: &Path,
    index: Option<&DedupIndex>,
) -> Result<(usize, u64), AppError> {
    let case_dir = data_dir.join("case").join(case_id.to_string());
    let assets_dir = case_dir.join("assets");
    if !assets_dir.is_dir() {
        return Ok((0, 0));
    }
    // Use the shared instance when given; otherwise open one (test/legacy path).
    // Shadow the owned fallback so the borrow lasts for the whole function.
    let fallback_index: Option<DedupIndex>;
    let index: Option<&DedupIndex> = match index {
        Some(idx) => Some(idx),
        None => {
            fallback_index = DedupIndex::open(data_dir).map_err(|e| AppError::Other(e.to_string())).ok();
            fallback_index.as_ref()
        }
    };
    let index = match index {
        Some(idx) => idx,
        None => return Ok((0, 0)), // Fallback open failed; dedup is a cache, so degrade gracefully
    };
    // Scan defaults and case assets so cross-case lookups can find matches
    index.scan_and_register(data_dir, "defaults")?;
    index.scan_and_register_cases(data_dir)?;
    dedup_case_assets_with_index(case_id, data_dir, index)
}

/// Dedup one case's assets using an index that's already open.
/// Matches against ALL indexed files (defaults and other cases).
/// Cross-case matches get promoted to defaults/shared/, and the other case is rewritten.
pub fn dedup_case_assets_with_index(
    case_id: u32,
    data_dir: &Path,
    index: &DedupIndex,
) -> Result<(usize, u64), AppError> {
    let case_dir = data_dir.join("case").join(case_id.to_string());
    let assets_dir = case_dir.join("assets");
    if !assets_dir.is_dir() {
        return Ok((0, 0));
    }

    // Read the manifest; when it's missing there's nothing to dedup, since it tracks which URLs point where
    let mut manifest = match read_manifest(&case_dir) {
        Ok(m) => m,
        Err(_) => return Ok((0, 0)),
    };

    // Read trial_data.json for the URL rewrites
    let trial_data_path = case_dir.join("trial_data.json");
    let mut trial_data: Option<serde_json::Value> = if trial_data_path.exists() {
        let text = fs::read_to_string(&trial_data_path)
            .map_err(|e| format!("Failed to read trial_data.json: {}", e))?;
        serde_json::from_str(&text)
            .map_err(|e| format!("Failed to parse trial_data.json: {}", e))
            .ok()
    } else {
        None
    };

    let mut deduped_count = 0usize;
    let mut bytes_saved = 0u64;
    let mut trial_data_modified = false;

    // Collect asset files up front so deleting during iteration doesn't hit borrow issues
    let asset_files: Vec<_> = match fs::read_dir(&assets_dir) {
        Ok(rd) => rd
            .filter_map(|e| e.ok())
            .filter(|e| e.path().is_file())
            .collect(),
        Err(_) => return Ok((0, 0)),
    };

    for entry in &asset_files {
        let file_path = entry.path();
        let file_size = match file_path.metadata() {
            Ok(m) => m.len(),
            Err(_) => continue,
        };
        let asset_filename = match file_path.file_name().and_then(|n| n.to_str()) {
            Some(n) => n.to_string(),
            None => continue,
        };

        // Hash the file for the index lookup
        let content_hash = match hash_file(&file_path) {
            Ok(h) => h,
            Err(_) => continue,
        };

        // Exclude this file from its own matches
        let self_reg_key = crate::downloader::asset_paths::case_asset(case_id, &asset_filename);
        let match_path = match index.find_by_hash(content_hash, Some(&self_reg_key)) {
            Some(p) => p,
            None => continue, // No duplicate exists
        };

        // Pick the target path: reuse defaults/ directly, or promote the case/ copy to shared
        let target_path = if match_path.starts_with("defaults/") {
            // Make sure the default file really exists on disk
            if !data_dir.join(&match_path).is_file() {
                continue;
            }
            match_path
        } else {
            // Cross-case match: promote it to defaults/shared/
            let source = data_dir.join(&match_path);
            if !source.is_file() {
                continue;
            }
            let shared_path = promote_to_shared(data_dir, &source, content_hash, index)
                .map_err(|e| AppError::Other(e.to_string()))?;
            // Point the other case at the shared copy
            rewrite_other_case(data_dir, &match_path, &shared_path, index)
                .map_err(|e| AppError::Other(e.to_string()))?;
            shared_path
        };

        let old_local_path = format!("assets/{}", asset_filename);

        // Find the asset_map URLs that point at this assets/ path
        let urls_to_update: Vec<String> = manifest
            .asset_map
            .iter()
            .filter(|(_, v)| **v == old_local_path)
            .map(|(k, _)| k.clone())
            .collect();

        if urls_to_update.is_empty() {
            continue; // No manifest entry points here, so skip
        }

        // Update the manifest
        for url in &urls_to_update {
            manifest.asset_map.insert(url.clone(), target_path.clone());
        }

        // Rewrite the references in trial_data.json
        if let Some(ref mut td) = trial_data {
            let old_server_path = crate::downloader::asset_paths::case_relative(case_id, &old_local_path);
            rewrite_value_recursive(td, &old_server_path, &target_path);
            trial_data_modified = true;
        }

        // Delete this case's duplicated file
        if fs::remove_file(&file_path).is_ok() {
            let _ = index.unregister(&self_reg_key);
            deduped_count += 1;
            bytes_saved += file_size;
        }
    }

    if deduped_count > 0 {
        // Save the updated manifest
        manifest.assets.total_downloaded = manifest.asset_map.len();
        write_manifest(&manifest, &case_dir)
            .map_err(|e| AppError::Other(e.to_string()))?;

        // Save the updated trial_data
        if trial_data_modified {
            if let Some(td) = &trial_data {
                let json = serde_json::to_string_pretty(td)
                    .map_err(|e| format!("Failed to serialize trial_data: {}", e))?;
                fs::write(&trial_data_path, json)
                    .map_err(|e| format!("Failed to write trial_data.json: {}", e))?;
            }
        }
    }

    Ok((deduped_count, bytes_saved))
}

/// Look in the dedup index for an existing copy with the given hash.
/// A match in defaults/ returns that path directly.
/// A match in another case is promoted to defaults/shared/, the other case is
/// rewritten, and the shared path comes back.
/// With no match, returns None.
///
/// Download and import pipelines use this to skip saving duplicate files.
pub fn check_and_promote(
    data_dir: &Path,
    content_hash: u64,
    index: &DedupIndex,
    exclude: Option<&str>,
) -> Option<String> {
    let match_path = index.find_by_hash(content_hash, exclude)?;

    if match_path.starts_with("defaults/") {
        // Check that it's still on disk
        if data_dir.join(&match_path).is_file() {
            return Some(match_path);
        }
        return None;
    }

    // Cross-case match: promote it to defaults/shared/
    let source = data_dir.join(&match_path);
    if !source.is_file() {
        return None;
    }
    match promote_to_shared(data_dir, &source, content_hash, index) {
        Ok(shared_path) => {
            let _ = rewrite_other_case(data_dir, &match_path, &shared_path, index);
            Some(shared_path)
        }
        Err(_) => None,
    }
}

/// Promote a file to defaults/shared/ with hash-based naming.
/// Idempotent: when the destination already exists, the copy is skipped but the path still comes back.
/// Gives back the new relative path (e.g., "defaults/shared/a1b2/a1b2c3d4e5f67890.png").
pub(crate) fn promote_to_shared(
    data_dir: &Path,
    source_path: &Path,
    content_hash: u64,
    index: &DedupIndex,
) -> Result<String, AppError> {
    let ext = source_path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_lowercase())
        .unwrap_or_default();
    let shared_relative = crate::downloader::asset_paths::shared_asset(content_hash, &ext);
    let dest = data_dir.join(&shared_relative);

    if !dest.is_file() {
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create shared dir: {}", e))?;
        }
        fs::copy(source_path, &dest)
            .map_err(|e| format!("Failed to promote to shared: {}", e))?;
    }

    // Record the shared path in the index, re-registering if needed
    let size = dest.metadata().map(|m| m.len()).unwrap_or(0);
    let _ = index.register(&shared_relative, size, content_hash);

    Ok(shared_relative)
}

/// Rewrite another case's manifest and trial_data to point at a promoted shared path.
/// Deletes the old file and removes it from the index.
/// Skips quietly when the case directory or manifest is missing (the case may have been deleted).
pub(crate) fn rewrite_other_case(
    data_dir: &Path,
    old_case_relative: &str,  // Format: "case/{id}/assets/{filename}"
    new_shared_path: &str,    // Format: "defaults/shared/a1b2/a1b2c3d4.png"
    index: &DedupIndex,
) -> Result<(), AppError> {
    // Pull the case ID out of the path
    let parts: Vec<&str> = old_case_relative.splitn(4, '/').collect();
    if parts.len() < 4 || parts[0] != "case" {
        return Ok(()); // Not a case path, so skip
    }
    let other_case_id: u32 = match parts[1].parse() {
        Ok(id) => id,
        Err(_) => return Ok(()),
    };
    let other_case_dir = data_dir.join("case").join(other_case_id.to_string());
    if !other_case_dir.is_dir() {
        return Ok(()); // The case was deleted
    }
    let old_local_path = format!("assets/{}", parts[3]); // Format: "assets/filename.png"

    // Rewrite the manifest
    if let Ok(mut manifest) = read_manifest(&other_case_dir) {
        let urls_to_update: Vec<String> = manifest.asset_map.iter()
            .filter(|(_, v)| **v == old_local_path)
            .map(|(k, _)| k.clone())
            .collect();
        if !urls_to_update.is_empty() {
            for url in &urls_to_update {
                manifest.asset_map.insert(url.clone(), new_shared_path.to_string());
            }
            manifest.assets.total_downloaded = manifest.asset_map.len();
            let _ = write_manifest(&manifest, &other_case_dir);
        }
    }

    // Rewrite the trial_data.json file
    let td_path = other_case_dir.join("trial_data.json");
    if td_path.exists() {
        if let Ok(text) = fs::read_to_string(&td_path) {
            if let Ok(mut td) = serde_json::from_str::<serde_json::Value>(&text) {
                let old_server_path = crate::downloader::asset_paths::case_relative(other_case_id, &old_local_path);
                rewrite_value_recursive(&mut td, &old_server_path, new_shared_path);
                if let Ok(json) = serde_json::to_string_pretty(&td) {
                    let _ = fs::write(&td_path, json);
                }
            }
        }
    }

    // Delete the other case's copy
    let other_file = data_dir.join(old_case_relative);
    if other_file.is_file() {
        let _ = fs::remove_file(&other_file);
    }

    // Remove the old path from the index
    let _ = index.unregister(old_case_relative);

    Ok(())
}

/// Clear default assets that no case manifest references.
/// Scans every manifest to collect the used defaults/ paths, then deletes the rest.
/// Returns the pair (files_deleted, bytes_freed).
pub fn clear_unused_defaults(data_dir: &Path, index: Option<&DedupIndex>) -> Result<(usize, u64), AppError> {
    // Gather every defaults/ path referenced by a case manifest
    let mut used_defaults: std::collections::HashSet<String> = std::collections::HashSet::new();
    let cases_dir = data_dir.join("case");
    if cases_dir.is_dir() {
        if let Ok(entries) = fs::read_dir(&cases_dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_dir() {
                    continue;
                }
                if let Ok(manifest) = read_manifest(&path) {
                    for local_path in manifest.asset_map.values() {
                        if local_path.starts_with("defaults/") {
                            used_defaults.insert(normalize_path(local_path));
                        }
                    }
                }
            }
        }
    }

    // Walk defaults/ and delete files outside the used set
    let defaults_dir = data_dir.join("defaults");
    if !defaults_dir.is_dir() {
        return Ok((0, 0));
    }

    // Protect VFS pointers in both directions: a used pointer protects its target,
    // and a used target protects its pointer. GC then can't break either side.
    fn collect_vfs_pointers_for_gc(dir: &Path, base_dir: &Path, pairs: &mut Vec<(String, String)>) {
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    collect_vfs_pointers_for_gc(&path, base_dir, pairs);
                } else if let Some(target) = crate::downloader::vfs::read_vfs_pointer(&path) {
                    if let Ok(rel) = path.strip_prefix(base_dir) {
                        pairs.push((normalize_path(&rel.to_string_lossy()), target));
                    }
                }
            }
        }
    }
    let mut pointer_pairs: Vec<(String, String)> = Vec::new();
    collect_vfs_pointers_for_gc(&defaults_dir, data_dir, &mut pointer_pairs);
    for (pointer_rel, target_rel) in &pointer_pairs {
        if used_defaults.contains(pointer_rel) {
            used_defaults.insert(target_rel.clone());
        }
        if used_defaults.contains(target_rel) {
            used_defaults.insert(pointer_rel.clone());
        }
    }

    // Use the shared instance when given; otherwise open one (test/legacy path).
    let fallback_index: Option<DedupIndex>;
    let index: Option<&DedupIndex> = match index {
        Some(idx) => Some(idx),
        None => {
            fallback_index = DedupIndex::open(data_dir).ok();
            fallback_index.as_ref()
        }
    };

    let mut deleted_count = 0usize;
    let mut bytes_freed = 0u64;

    fn walk_and_clean(
        dir: &std::path::Path,
        base_dir: &std::path::Path,
        used: &std::collections::HashSet<String>,
        index: Option<&DedupIndex>,
        deleted: &mut usize,
        freed: &mut u64,
    ) {
        let entries = match fs::read_dir(dir) {
            Ok(e) => e,
            Err(_) => return,
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                walk_and_clean(&path, base_dir, used, index, deleted, freed);
                // Clean up empty directories
                let _ = fs::remove_dir(&path);
            } else if path.is_file() {
                let relative = match path.strip_prefix(base_dir) {
                    Ok(r) => normalize_path(&r.to_string_lossy()),
                    Err(_) => continue,
                };
                if !used.contains(&relative) {
                    // Keep VFS pointers whose target is still referenced
                    if let Some(target) = crate::downloader::vfs::read_vfs_pointer(&path) {
                        if used.contains(&normalize_path(&target)) {
                            continue;
                        }
                    }
                    let size = path.metadata().map(|m| m.len()).unwrap_or(0);
                    if fs::remove_file(&path).is_ok() {
                        // Remove it from the persistent index
                        if let Some(idx) = index {
                            let _ = idx.unregister(&relative);
                        }
                        *deleted += 1;
                        *freed += size;
                    }
                }
            }
        }
    }

    walk_and_clean(&defaults_dir, data_dir, &used_defaults, index, &mut deleted_count, &mut bytes_freed);

    Ok((deleted_count, bytes_freed))
}

/// List every case directory under `data_dir/case/` whose name parses as a numeric ID.
pub fn list_case_dirs(data_dir: &Path) -> Result<Vec<(u32, std::path::PathBuf)>, AppError> {
    let cases_dir = data_dir.join("case");
    if !cases_dir.is_dir() {
        return Ok(Vec::new());
    }
    let mut result = Vec::new();
    let entries = fs::read_dir(&cases_dir)
        .map_err(|e| format!("Failed to read case directory: {}", e))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            if let Ok(id) = name.parse::<u32>() {
                result.push((id, path));
            }
        }
    }
    result.sort_by_key(|(id, _)| *id);
    Ok(result)
}
