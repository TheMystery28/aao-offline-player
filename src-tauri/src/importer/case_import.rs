//! Importing cases from `.aaocase` ZIP files.
//!
//! ZIP archives can hold one or more cases, including sequences and collections.
//! Extraction deduplicates as it goes and routes assets to the right place in
//! the global defaults pool.

use std::fs;
use std::io;
use std::path::Path;

use serde_json::Value;

use crate::downloader::manifest::{CaseManifest, read_manifest, write_manifest};
use crate::downloader::dedup::DedupIndex;
use crate::error::AppError;

// Helpers imported from sibling modules (merge_plugin_param_overrides, etc.)
use super::*;
use super::shared::{ImportResult, read_zip_text};

/// Outcome of writing one ZIP entry and checking it against the dedup index.
enum ExtractResult {
    /// The file landed on disk and is registered in the index.
    Written,
    /// The entry duplicated existing content. The copy on disk is removed, and
    /// the variant returns (index_key, existing_path, size).
    Deduped { index_key: String, existing_path: String, size: u64 },
    /// Ignored because it's JSON metadata or a directory.
    Skipped,
}

/// Write a ZIP entry to disk, then check it against the dedup index.
/// When a duplicate already exists, delete the file we just wrote and return
/// `Deduped`. Otherwise register it and return `Written`. JSON files and
/// directories return `Skipped`.
fn extract_and_dedup(
    dest_path: &std::path::Path,
    entry_name: &str,
    index_key: &str,
    dedup_index: Option<&DedupIndex>,
    engine_dir: &std::path::Path,
) -> ExtractResult {
    if entry_name.ends_with(".json") {
        return ExtractResult::Skipped;
    }
    // Reject VFS pointer files in ZIP imports (defensive; a fixed exporter shouldn't produce them)
    if let Some(target) = crate::downloader::vfs::read_vfs_pointer(dest_path) {
        log::warn!(
            "[IMPORT WARN] Rejected VFS pointer in ZIP: {} -> {}. Asset may be missing.",
            dest_path.display(), target
        );
        let _ = fs::remove_file(dest_path);
        return ExtractResult::Skipped;
    }
    if let Some(idx) = dedup_index {
        if let Ok(hash) = crate::downloader::dedup::hash_file(dest_path) {
            let size = dest_path.metadata().map(|m| m.len()).unwrap_or(0);
            if let Some(existing) = crate::downloader::dedup::check_and_promote(
                engine_dir, hash, idx, None,
            ) {
                if existing != index_key {
                    // Write a VFS pointer instead of plain deleting, since the server resolves it transparently
                    let _ = fs::remove_file(dest_path);
                    let _ = crate::downloader::vfs::write_vfs_pointer(dest_path, &existing);
                    return ExtractResult::Deduped {
                        index_key: index_key.to_string(),
                        existing_path: existing,
                        size,
                    };
                }
            }
            let _ = idx.register(index_key, size, hash);
        }
    }
    ExtractResult::Written
}

/// Bring in a case, sequence, or collection from a `.aaocase` ZIP file.
///
/// Detects the ZIP's internal format and hands off to the matching importer
/// (single case, multi-case, or collection).
///
/// # Arguments
///
/// * `zip_path` - Path to the `.aaocase` or `.zip` archive.
/// * `engine_dir` - Where the app keeps its data.
/// * `on_progress` - Optional callback for progress updates.
///
/// # Returns
///
/// An `ImportResult` holding the manifest and metadata.
pub fn import_aaocase_zip(zip_path: &Path, engine_dir: &Path, dedup_index: Option<&DedupIndex>, on_progress: Option<&dyn Fn(usize, usize)>) -> Result<ImportResult, AppError> {
    let file = fs::File::open(zip_path)
        .map_err(|e| format!("Failed to open ZIP file: {}", e))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| format!("Invalid ZIP file: {}", e))?;

    let total_entries = archive.len();
    if let Some(cb) = &on_progress { cb(0, total_entries); }

    // Read saves.json if present, before case extraction consumes the archive
    let saves = match read_zip_text(&mut archive, "saves.json") {
        Ok(text) => {
            log::info!("[IMPORT] Found saves.json ({} bytes)", text.len());
            match serde_json::from_str::<Value>(&text) {
                Ok(val) => Some(val),
                Err(e) => {
                    log::warn!("[IMPORT] Failed to parse saves.json: {}", e);
                    None
                }
            }
        }
        Err(e) => {
            log::warn!("[IMPORT] No saves.json in ZIP: {}", e);
            None
        }
    };

    // collection.json marks the collection format
    if let Ok(coll_json) = read_zip_text(&mut archive, "collection.json") {
        let (collection, manifests, dedup_saved_bytes) =
            import_collection_zip(&mut archive, &coll_json, engine_dir, dedup_index, on_progress)?;

        // Add the collection to the collections store
        let mut coll_data = crate::collections::load_collections(engine_dir);
        coll_data.collections.push(collection.clone());
        crate::collections::save_collections(engine_dir, &coll_data)?;

        let manifest = manifests.first().cloned()
            .ok_or_else(|| AppError::Other("No cases were imported from the collection ZIP".to_string()))?;

        return Ok(ImportResult {
            manifest,
            saves,
            missing_defaults: missing_default_count(&manifests, engine_dir),
            batch_manifests: manifests,
            batch_errors: Vec::new(),
            dedup_saved_bytes,
            collection: Some(collection),
            sequence: None,
        });
    }

    // sequence.json marks the multi-case format
    if let Ok(seq_json) = read_zip_text(&mut archive, "sequence.json") {
        let (sequence, manifests, dedup_saved_bytes) =
            import_multi_case_zip(&mut archive, &seq_json, engine_dir, dedup_index, on_progress)?;

        let manifest = manifests.first().cloned()
            .ok_or_else(|| AppError::Other("No cases were imported from the multi-case ZIP".to_string()))?;

        return Ok(ImportResult {
            manifest,
            saves,
            missing_defaults: missing_default_count(&manifests, engine_dir),
            batch_manifests: manifests,
            batch_errors: Vec::new(),
            dedup_saved_bytes,
            collection: None,
            sequence: Some(sequence),
        });
    }

    // Legacy single-case format
    let output = import_single_case_zip(&mut archive, engine_dir, dedup_index, on_progress)?;

    // Count defaults listed in the manifest's asset_map that are missing on disk.
    let missing_defaults = output.manifest.asset_map.values()
        .filter(|p| p.starts_with("defaults/") && !engine_dir.join(p).is_file())
        .count();

    Ok(ImportResult { manifest: output.manifest, saves, missing_defaults, batch_manifests: Vec::new(), batch_errors: Vec::new(), dedup_saved_bytes: output.dedup_saved_bytes, collection: None, sequence: None })
}

fn missing_default_count(manifests: &[CaseManifest], engine_dir: &Path) -> usize {
    let mut missing: std::collections::HashSet<&str> = std::collections::HashSet::new();
    for case_manifest in manifests {
        for path in case_manifest.asset_map.values() {
            if path.starts_with("defaults/") && !engine_dir.join(path).is_file() {
                missing.insert(path.as_str());
            }
        }
    }
    missing.len()
}

/// Import the case directories and shared defaults from a sequence or collection ZIP.
///
/// Walks every `{case_id}/` tree, writes shared `defaults/` entries, applies dedup
/// pointers, and rewrites the manifests and trial data for deduplicated assets.
/// Returns the first manifest along with the bytes saved.
fn import_case_directories(
    archive: &mut zip::ZipArchive<fs::File>,
    case_ids: &[u32],
    engine_dir: &Path,
    dedup_index: Option<&DedupIndex>,
    on_progress: Option<&dyn Fn(usize, usize)>,
) -> Result<(Vec<CaseManifest>, u64), AppError> {
    let mut manifests: Vec<CaseManifest> = Vec::new();
    let total_entries = archive.len();
    let mut progress_count: usize = 0;

    // Reuse the shared instance when given one; otherwise open our own (test/legacy path).
    let fallback_index: Option<DedupIndex>;
    let dedup_index: Option<&DedupIndex> = match dedup_index {
        Some(idx) => Some(idx),
        None => {
            fallback_index = crate::downloader::dedup::DedupIndex::open(engine_dir).ok();
            fallback_index.as_ref()
        }
    };
    let mut dedup_saved_bytes: u64 = 0;
    // Tuples of (case_id, old_index_key, new_dedup_path)
    let mut deduped_assets: Vec<(u32, String, String)> = Vec::new();

    for &case_id in case_ids {
        let case_dir = engine_dir.join("case").join(case_id.to_string());

        if case_dir.join("manifest.json").exists() {
            if !manifests.iter().any(|m| m.case_id == case_id) {
                manifests.push(read_manifest(&case_dir)?);
            }
            continue;
        }

        fs::create_dir_all(&case_dir)
            .map_err(|e| format!("Failed to create case directory: {}", e))?;

        let prefix = format!("{}/", case_id);
        for i in 0..archive.len() {
            let mut entry = archive
                .by_index(i)
                .map_err(|e| format!("Failed to read ZIP entry {}: {}", i, e))?;

            let entry_name = entry.name()?.to_string();
            if !entry_name.starts_with(&prefix) {
                continue;
            }

            let relative = &entry_name[prefix.len()..];
            if relative.is_empty() {
                continue;
            }

            if entry.is_dir() {
                let _ = fs::create_dir_all(case_dir.join(relative));
                continue;
            }

            let dest_path = case_dir.join(relative);
            if let Some(parent) = dest_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("Failed to create directory for {}: {}", entry_name, e))?;
            }

            let mut outfile = fs::File::create(&dest_path)
                .map_err(|e| format!("Failed to create {}: {}", entry_name, e))?;
            io::copy(&mut entry, &mut outfile)
                .map_err(|e| format!("Failed to write {}: {}", entry_name, e))?;
            drop(outfile);

            let index_key = crate::downloader::paths::normalize_path(
                &crate::downloader::asset_paths::case_relative(case_id, relative)
            );
            if let ExtractResult::Deduped { index_key, existing_path, size } =
                extract_and_dedup(&dest_path, relative, &index_key, dedup_index, engine_dir)
            {
                dedup_saved_bytes += size;
                deduped_assets.push((case_id, index_key, existing_path));
                progress_count += 1;
                if let Some(cb) = &on_progress { cb(progress_count, total_entries); }
                continue;
            }

            progress_count += 1;
            if let Some(cb) = &on_progress { cb(progress_count, total_entries); }
        }

        if case_dir.join("manifest.json").exists() {
            let manifest = read_manifest(&case_dir)?;
            if !manifests.iter().any(|m| m.case_id == case_id) {
                manifests.push(manifest);
            }
        }
    }

    // Unpack defaults/ into the shared engine directory.
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Failed to read ZIP entry {}: {}", i, e))?;

        let entry_name = entry.name()?.to_string();
        if !entry_name.starts_with("defaults/") {
            continue;
        }

        let dest_path = engine_dir.join(&entry_name);
        if entry.is_dir() {
            let _ = fs::create_dir_all(&dest_path);
            continue;
        }

        if let Some(parent) = dest_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create directory for {}: {}", entry_name, e))?;
        }

        let mut outfile = fs::File::create(&dest_path)
            .map_err(|e| format!("Failed to create {}: {}", entry_name, e))?;
        io::copy(&mut entry, &mut outfile)
            .map_err(|e| format!("Failed to write {}: {}", entry_name, e))?;
        drop(outfile);

        // Defaults are canonical and get registered without dedup.
        let index_key = crate::downloader::paths::normalize_path(&entry_name);
        if let Some(ref idx) = dedup_index {
            if let Ok(hash) = crate::downloader::dedup::hash_file(&dest_path) {
                let size = dest_path.metadata().map(|m| m.len()).unwrap_or(0);
                let _ = idx.register(&index_key, size, hash);
            }
        }

        progress_count += 1;
        if let Some(cb) = &on_progress { cb(progress_count, total_entries); }
    }

    for &case_id in case_ids {
        let case_deduped: Vec<&(u32, String, String)> = deduped_assets.iter()
            .filter(|(cid, _, _)| *cid == case_id)
            .collect();
        if case_deduped.is_empty() {
            continue;
        }
        let case_dir = engine_dir.join("case").join(case_id.to_string());
        if let Ok(mut manifest) = read_manifest(&case_dir) {
            for (_, old_key, new_path) in &case_deduped {
                let old_local = old_key.strip_prefix(&crate::downloader::asset_paths::case_prefix(case_id))
                    .unwrap_or(old_key);
                let urls: Vec<String> = manifest.asset_map.iter()
                    .filter(|(_, v)| v.as_str() == old_local)
                    .map(|(k, _)| k.clone()).collect();
                for url in urls {
                    manifest.asset_map.insert(url, new_path.to_string());
                }
            }
            manifest.assets.total_downloaded = manifest.asset_map.len();
            if let Err(e) = write_manifest(&manifest, &case_dir) {
                log::warn!("[IMPORT] Failed to write manifest: {}", e);
            }

            let td_path = case_dir.join("trial_data.json");
            if td_path.exists() {
                if let Ok(text) = fs::read_to_string(&td_path) {
                    if let Ok(mut td) = serde_json::from_str::<Value>(&text) {
                        for (cid, old_key, new_path) in &case_deduped {
                            let old_local = old_key.strip_prefix(&crate::downloader::asset_paths::case_prefix(*cid))
                                .unwrap_or(old_key);
                            let old_server = crate::downloader::asset_paths::case_relative(*cid, old_local);
                            crate::downloader::dedup::rewrite_value_recursive(&mut td, &old_server, new_path);
                        }
                        if let Ok(json) = serde_json::to_string_pretty(&td) {
                            if let Err(e) = fs::write(&td_path, json) {
                                log::warn!("[IMPORT] Failed to write {}: {}", td_path.display(), e);
                            }
                        }
                    }
                }
            }

            if manifests.iter().any(|m| m.case_id == case_id) {
                let updated = read_manifest(&case_dir)?;
                if let Some(index) = manifests.iter().position(|m| m.case_id == case_id) {
                    manifests[index] = updated;
                }
            }
        }
    }

    Ok((manifests, dedup_saved_bytes))
}

/// Returns the sequence metadata, every imported case manifest, and the bytes saved by dedup.
fn import_multi_case_zip(
    archive: &mut zip::ZipArchive<fs::File>,
    seq_json: &str,
    engine_dir: &Path,
    dedup_index: Option<&DedupIndex>,
    on_progress: Option<&dyn Fn(usize, usize)>,
) -> Result<(SequenceInfo, Vec<CaseManifest>, u64), AppError> {
    let seq_value: Value = serde_json::from_str(seq_json)
        .map_err(|e| format!("Failed to parse sequence.json: {}", e))?;

    let case_list = seq_value["list"]
        .as_array()
        .ok_or_else(|| AppError::Other("sequence.json missing 'list' array".to_string()))?;
    let title = seq_value["title"]
        .as_str()
        .unwrap_or("Imported Sequence")
        .to_string();

    let case_ids: Vec<u32> = case_list
        .iter()
        .filter_map(|p| p["id"].as_u64().map(|id| id as u32))
        .collect();

    if case_ids.is_empty() {
        return Err("sequence.json has empty list".to_string().into());
    }

    let (manifests, dedup_saved_bytes) = import_case_directories(
        archive,
        &case_ids,
        engine_dir,
        dedup_index,
        on_progress,
    )?;

    if manifests.is_empty() {
        return Err(AppError::Other("No cases were imported from the multi-case ZIP".to_string()));
    }

    let sequence = SequenceInfo { title, list: case_list.clone() };
    Ok((sequence, manifests, dedup_saved_bytes))
}

/// Import all cases from a collection ZIP that carries a collection.json.
/// Returns the rebuilt Collection object, every imported case manifest, and the bytes saved by dedup.
fn import_collection_zip(
    archive: &mut zip::ZipArchive<fs::File>,
    coll_json: &str,
    engine_dir: &Path,
    dedup_index: Option<&DedupIndex>,
    on_progress: Option<&dyn Fn(usize, usize)>,
) -> Result<(crate::collections::Collection, Vec<CaseManifest>, u64), AppError> {
    let coll_value: Value = serde_json::from_str(coll_json)
        .map_err(|e| format!("Failed to parse collection.json: {}", e))?;

    let title = coll_value["title"]
        .as_str()
        .unwrap_or("Imported Collection")
        .to_string();

    let items: Vec<crate::collections::CollectionItem> = match coll_value.get("items") {
        Some(arr) => serde_json::from_value(arr.clone()).unwrap_or_default(),
        None => Vec::new(),
    };

    // Scan the ZIP for case directories (entries like "{case_id}/manifest.json") so
    // every included case is found, whether it stands alone or belongs to a sequence.
    let mut case_ids: Vec<u32> = Vec::new();
    for i in 0..archive.len() {
        if let Ok(entry) = archive.by_index(i) {
            let name = entry.name()?.to_string();
            if let Some(prefix) = name.strip_suffix("/manifest.json") {
                if let Ok(id) = prefix.parse::<u32>() {
                    if !case_ids.contains(&id) {
                        case_ids.push(id);
                    }
                }
            }
        }
    }

    if case_ids.is_empty() {
        return Err("Collection ZIP contains no case data".to_string().into());
    }

    let (manifests, dedup_saved_bytes) = import_case_directories(
        archive,
        &case_ids,
        engine_dir,
        dedup_index,
        on_progress,
    )?;

    if manifests.is_empty() {
        return Err(AppError::Other("No cases were imported from the collection ZIP".to_string()));
    }

    // Assemble the Collection object
    let collection = crate::collections::Collection {
        id: crate::collections::generate_id(),
        title,
        items,
        created_date: crate::collections::now_iso8601(),
    };

    Ok((collection, manifests, dedup_saved_bytes))
}


/// Import a single case from a legacy `.aaocase` ZIP.
fn import_single_case_zip(
    archive: &mut zip::ZipArchive<fs::File>,
    engine_dir: &Path,
    dedup_index: Option<&DedupIndex>,
    on_progress: Option<&dyn Fn(usize, usize)>,
) -> Result<super::shared::ImportOutput, AppError> {
    // 1. Read manifest.json from the ZIP to get the case_id
    let manifest_json = read_zip_text(archive, "manifest.json")?;
    let zip_manifest: CaseManifest = serde_json::from_str(&manifest_json)
        .map_err(|e| format!("Failed to parse manifest.json from ZIP: {}", e))?;

    let case_id = zip_manifest.case_id;
    let case_dir = engine_dir.join("case").join(case_id.to_string());

    if case_dir.join("manifest.json").exists() {
        return Err(format!(
            "Case {} already exists in your library. Delete it first if you want to reimport.",
            case_id
        ).into());
    }

    fs::create_dir_all(&case_dir)
        .map_err(|e| format!("Failed to create case directory: {}", e))?;

    // Reuse the shared instance when given one; otherwise open our own (test/legacy path).
    let fallback_index: Option<DedupIndex>;
    let dedup_index: Option<&DedupIndex> = match dedup_index {
        Some(idx) => Some(idx),
        None => {
            fallback_index = crate::downloader::dedup::DedupIndex::open(engine_dir).ok();
            fallback_index.as_ref()
        }
    };
    let mut dedup_saved_bytes: u64 = 0;

    // 2. Unpack every file from the ZIP
    //    - defaults/* entries land in engine_dir/defaults/* (shared across cases)
    //    - everything else lands in case_dir/ (case-specific)
    let total = archive.len();
    let mut deduped_assets: Vec<(String, String)> = Vec::new(); // Pairs of (old_index_key, new_dedup_path)
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Failed to read ZIP entry {}: {}", i, e))?;

        let entry_name = entry.name()?.to_string();

        // Send defaults/ entries to engine_dir and plugins/ entries to the global plugins/ folder
        let is_default = entry_name.starts_with("defaults/");
        let is_plugin = entry_name.starts_with("plugins/");
        let dest_path = if is_default {
            engine_dir.join(&entry_name)
        } else if is_plugin {
            engine_dir.join(&entry_name) // plugins/ maps to engine_dir/plugins/ (global)
        } else {
            case_dir.join(&entry_name)
        };

        // Directories only need to exist
        if entry.is_dir() {
            let _ = fs::create_dir_all(&dest_path);
            continue;
        }

        // Write the file to disk
        if let Some(parent) = dest_path.parent() {
            fs::create_dir_all(parent)
                .map_err(|e| format!("Failed to create directory for {}: {}", entry_name, e))?;
        }

        let mut outfile = fs::File::create(&dest_path)
            .map_err(|e| format!("Failed to create {}: {}", entry_name, e))?;
        io::copy(&mut entry, &mut outfile)
            .map_err(|e| format!("Failed to write {}: {}", entry_name, e))?;
        drop(outfile);

        // Skip dedup for plugin files, since they aren't case assets
        if is_plugin {
            if let Some(cb) = &on_progress { cb(i + 1, total); }
            continue;
        }

        let index_key = if is_default {
            crate::downloader::paths::normalize_path(&entry_name)
        } else {
            crate::downloader::paths::normalize_path(&crate::downloader::asset_paths::case_relative(case_id, &entry_name))
        };
        match extract_and_dedup(&dest_path, &entry_name, &index_key, dedup_index, engine_dir) {
            ExtractResult::Deduped { index_key, existing_path, size } => {
                dedup_saved_bytes += size;
                deduped_assets.push((index_key, existing_path));
                if let Some(cb) = &on_progress { cb(i + 1, total); }
                continue;
            }
            _ => {}
        }

        if let Some(cb) = &on_progress { cb(i + 1, total); }
    }

    // 3. Detect case_config. Plugins live in the global pool now.
    let has_case_config = case_dir.join("case_config.json").is_file();

    // When plugins were extracted into the global pool, register them in the global manifest
    let global_plugins_manifest = engine_dir.join("plugins").join("manifest.json");
    if global_plugins_manifest.exists() || engine_dir.join("plugins").is_dir() {
        // Read the extracted plugin manifest for its script names
        let plugin_manifest_path = engine_dir.join("plugins").join("manifest.json");
        if plugin_manifest_path.exists() {
            if let Ok(text) = fs::read_to_string(&plugin_manifest_path) {
                if let Ok(pm) = serde_json::from_str::<serde_json::Value>(&text) {
                    // Register only when this looks like a simple aaoplug manifest, with scripts and no plugins config
                    if pm.get("scripts").is_some() && pm.get("plugins").is_none() {
                        let scripts: Vec<String> = pm.get("scripts")
                            .and_then(|s| s.as_array())
                            .map(|arr| arr.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect())
                            .unwrap_or_default();
                        for script in &scripts {
                            let code = fs::read_to_string(engine_dir.join("plugins").join(script)).unwrap_or_default();
                            let descriptors = extract_plugin_descriptors(&code);
                            let _ = upsert_plugin_manifest(engine_dir, script, "case", &[case_id], descriptors);
                        }
                    }
                }
            }
        }
    }

    // 4. Load the manifest we just extracted, falling back to the copy from the ZIP
    let final_manifest_path = case_dir.join("manifest.json");
    let mut manifest = if final_manifest_path.exists() {
        read_manifest(&case_dir)?
    } else {
        zip_manifest
    };
    manifest.has_plugins = false; // Plugins live in the global pool now
    manifest.has_case_config = has_case_config;
    write_manifest(&manifest, &case_dir)?;

    // Import param overrides from plugin_params.json when it's present
    let plugin_params_path = case_dir.join("plugin_params.json");
    if plugin_params_path.exists() {
        if let Ok(text) = fs::read_to_string(&plugin_params_path) {
            if let Ok(overrides) = serde_json::from_str::<serde_json::Value>(&text) {
                merge_plugin_param_overrides(&overrides, engine_dir);
            }
        }
        // Delete the import-only file from the case directory
        let _ = fs::remove_file(&plugin_params_path);
    }

    // Rewrite the manifest and trial_data for assets deduped during extraction
    if !deduped_assets.is_empty() {
        for (old_key, new_path) in &deduped_assets {
            let old_local = old_key.strip_prefix(&crate::downloader::asset_paths::case_prefix(case_id))
                .unwrap_or(old_key);
            let urls: Vec<String> = manifest.asset_map.iter()
                .filter(|(_, v)| v.as_str() == old_local)
                .map(|(k, _)| k.clone()).collect();
            for url in urls {
                manifest.asset_map.insert(url, new_path.clone());
            }
        }
        manifest.assets.total_downloaded = manifest.asset_map.len();
        write_manifest(&manifest, &case_dir)?;

        let td_path = case_dir.join("trial_data.json");
        if td_path.exists() {
            if let Ok(text) = fs::read_to_string(&td_path) {
                if let Ok(mut td) = serde_json::from_str::<Value>(&text) {
                    for (old_key, new_path) in &deduped_assets {
                        let old_local = old_key.strip_prefix(&crate::downloader::asset_paths::case_prefix(case_id))
                            .unwrap_or(old_key);
                        let old_server = crate::downloader::asset_paths::case_relative(case_id, old_local);
                        crate::downloader::dedup::rewrite_value_recursive(&mut td, &old_server, new_path);
                    }
                    if let Ok(json) = serde_json::to_string_pretty(&td) {
                        if let Err(e) = fs::write(&td_path, json) {
                            log::warn!("[IMPORT] Failed to write {}: {}", td_path.display(), e);
                        }
                    }
                }
            }
        }
    }

    Ok(super::shared::ImportOutput { manifest, dedup_saved_bytes })
}
