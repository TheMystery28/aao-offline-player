//! Exporting cases, sequences, and collections as `.aaocase` ZIP files.
//!
//! Each ZIP is self-contained: it carries all case metadata, assets, and
//! optionally game saves and plugins.

use std::fs;
use std::io;
use std::path::Path;

use serde_json::Value;

use crate::downloader::manifest::CaseManifest;
use crate::downloader::paths::normalize_path;
use crate::error::AppError;

/// Scan defaults/ for VFS pointers that point at a target in the given set.
/// Adds the pointer paths to the set so they get exported as real files, which
/// makes sure deduped sprites (e.g., charsStill/ pointing to chars/) are included.
fn collect_vfs_pointers_for_export(engine_dir: &Path, defaults: &mut std::collections::HashSet<String>) {
    let defaults_dir = engine_dir.join("defaults");
    if !defaults_dir.is_dir() {
        return;
    }
    let targets: std::collections::HashSet<String> = defaults.clone();
    fn walk(dir: &Path, base: &Path, targets: &std::collections::HashSet<String>, out: &mut Vec<String>) {
        if let Ok(entries) = fs::read_dir(dir) {
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_dir() {
                    walk(&path, base, targets, out);
                } else if let Some(target) = crate::downloader::vfs::read_vfs_pointer(&path) {
                    let target_normalized = normalize_path(&target);
                    if targets.contains(&target_normalized) {
                        if let Ok(rel) = path.strip_prefix(base) {
                            out.push(normalize_path(&rel.to_string_lossy()));
                        }
                    }
                }
            }
        }
    }
    let mut pointer_paths = Vec::new();
    walk(&defaults_dir, engine_dir, &targets, &mut pointer_paths);
    for p in pointer_paths {
        defaults.insert(p);
    }
}

const CASE_METADATA_FILES: [&str; 3] = ["manifest.json", "trial_info.json", "trial_data.json"];

struct ZipProgress<'a> {
    on_progress: Option<&'a dyn Fn(usize, usize)>,
    total: usize,
    completed: usize,
}

impl<'a> ZipProgress<'a> {
    fn new(total: usize, on_progress: Option<&'a dyn Fn(usize, usize)>) -> Self {
        Self { on_progress, total, completed: 0 }
    }

    fn advance(&mut self) {
        self.advance_with_total(self.total);
    }

    fn advance_with_total(&mut self, total: usize) {
        self.completed += 1;
        if let Some(cb) = &self.on_progress {
            cb(self.completed, total);
        }
    }
}

fn count_case_payload_files(engine_dir: &Path, case_ids: &[u32]) -> usize {
    let mut total = 0;
    for &case_id in case_ids {
        let case_dir = engine_dir.join("case").join(case_id.to_string());
        if !case_dir.exists() {
            continue;
        }
        for name in &CASE_METADATA_FILES {
            if case_dir.join(name).exists() {
                total += 1;
            }
        }
        let assets_dir = case_dir.join("assets");
        if assets_dir.is_dir() {
            if let Ok(entries) = fs::read_dir(&assets_dir) {
                total += entries
                    .filter_map(|e| e.ok())
                    .filter(|e| e.path().is_file())
                    .count();
            }
        }
    }
    total
}

fn write_case_payload(
    zip: &mut zip::ZipWriter<fs::File>,
    case_id: u32,
    engine_dir: &Path,
    options: zip::write::SimpleFileOptions,
    progress: &mut ZipProgress,
) -> Result<(), AppError> {
    let case_dir = engine_dir.join("case").join(case_id.to_string());
    if !case_dir.exists() {
        return Err(format!("Case {} not found", case_id).into());
    }

    let prefix = format!("{}/", case_id);

    for name in &CASE_METADATA_FILES {
        let path = case_dir.join(name);
        if !path.exists() {
            continue;
        }
        let zip_path = format!("{}{}", prefix, name);
        let data = fs::read(&path)
            .map_err(|e| format!("Failed to read {}: {}", zip_path, e))?;
        zip.start_file(zip_path.as_str(), options)
            .map_err(|e| format!("Failed to add {}: {}", zip_path, e))?;
        io::Write::write_all(zip, &data)
            .map_err(|e| format!("Failed to write {}: {}", zip_path, e))?;
        progress.advance();
    }

    let assets_dir = case_dir.join("assets");
    if assets_dir.is_dir() {
        if let Ok(entries) = fs::read_dir(&assets_dir) {
            for entry in entries.filter_map(|e| e.ok()).filter(|e| e.path().is_file()) {
                let path = entry.path();
                let path = crate::downloader::vfs::resolve_path(&path, engine_dir, engine_dir);
                let filename = entry.file_name();
                let zip_path = format!("{}assets/{}", prefix, filename.to_string_lossy());
                let data = fs::read(&path)
                    .map_err(|e| format!("Failed to read asset {}: {}", zip_path, e))?;
                zip.start_file(zip_path.as_str(), options)
                    .map_err(|e| format!("Failed to add {}: {}", zip_path, e))?;
                io::Write::write_all(zip, &data)
                    .map_err(|e| format!("Failed to write {}: {}", zip_path, e))?;
                progress.advance();
            }
        }
    }

    Ok(())
}

fn collect_defaults_for_export(
    engine_dir: &Path,
    case_ids: &[u32],
) -> std::collections::HashSet<String> {
    let mut seen_defaults: std::collections::HashSet<String> = std::collections::HashSet::new();
    for &case_id in case_ids {
        let manifest_path = engine_dir
            .join("case")
            .join(case_id.to_string())
            .join("manifest.json");
        if let Ok(data) = fs::read_to_string(&manifest_path) {
            if let Ok(manifest) = serde_json::from_str::<CaseManifest>(&data) {
                for path in manifest.asset_map.values() {
                    if path.starts_with("defaults/") && engine_dir.join(path).is_file() {
                        seen_defaults.insert(path.clone());
                    }
                }
            }
        }
    }
    collect_vfs_pointers_for_export(engine_dir, &mut seen_defaults);
    seen_defaults
}

fn write_default_assets(
    zip: &mut zip::ZipWriter<fs::File>,
    engine_dir: &Path,
    defaults: &std::collections::HashSet<String>,
    options: zip::write::SimpleFileOptions,
    progress: &mut ZipProgress,
) {
    let progress_total = progress.total + defaults.len();
    for default_path in defaults {
        let full_path = engine_dir.join(default_path);
        let full_path = crate::downloader::vfs::resolve_path(&full_path, engine_dir, engine_dir);
        if let Ok(data) = fs::read(&full_path) {
            let _ = zip.start_file(default_path.as_str(), options);
            let _ = io::Write::write_all(zip, &data);
            progress.advance_with_total(progress_total);
        }
    }
}

fn write_saves_json(
    zip: &mut zip::ZipWriter<fs::File>,
    saves: Option<&Value>,
    options: zip::write::SimpleFileOptions,
) -> Result<(), AppError> {
    if let Some(saves_data) = saves {
        let saves_bytes = serde_json::to_string_pretty(saves_data)
            .map_err(|e| format!("Failed to serialize saves: {}", e))?;
        zip.start_file("saves.json", options)
            .map_err(|e| format!("Failed to add saves.json to ZIP: {}", e))?;
        io::Write::write_all(zip, saves_bytes.as_bytes())
            .map_err(|e| format!("Failed to write saves.json to ZIP: {}", e))?;
    }
    Ok(())
}

fn write_plugin_params(
    zip: &mut zip::ZipWriter<fs::File>,
    engine_dir: &Path,
    case_ids: &[u32],
    sequence_titles: &[String],
    collection_ids: &[String],
    options: zip::write::SimpleFileOptions,
) -> Result<(), AppError> {
    let global_manifest_path = engine_dir.join("plugins").join("manifest.json");
    if !global_manifest_path.exists() {
        return Ok(());
    }
    let Ok(text) = fs::read_to_string(&global_manifest_path) else {
        return Ok(());
    };
    let Ok(gm) = serde_json::from_str::<serde_json::Value>(&text) else {
        return Ok(());
    };

    let mut plugin_params = serde_json::Map::new();
    if let Some(plugins) = gm.get("plugins").and_then(|p| p.as_object()) {
        for (plugin_name, plugin_cfg) in plugins {
            if let Some(params) = plugin_cfg.get("params").and_then(|p| p.as_object()) {
                let mut overrides = serde_json::Map::new();

                if let Some(by_case) = params.get("by_case").and_then(|bc| bc.as_object()) {
                    let mut case_overrides = serde_json::Map::new();
                    for &cid in case_ids {
                        let key = cid.to_string();
                        if let Some(v) = by_case.get(&key) {
                            case_overrides.insert(key, v.clone());
                        }
                    }
                    if !case_overrides.is_empty() {
                        overrides.insert("by_case".to_string(), serde_json::Value::Object(case_overrides));
                    }
                }

                if let Some(by_seq) = params.get("by_sequence").and_then(|bs| bs.as_object()) {
                    let mut seq_overrides = serde_json::Map::new();
                    for title in sequence_titles {
                        if let Some(v) = by_seq.get(title) {
                            seq_overrides.insert(title.clone(), v.clone());
                        }
                    }
                    if !seq_overrides.is_empty() {
                        overrides.insert("by_sequence".to_string(), serde_json::Value::Object(seq_overrides));
                    }
                }

                if let Some(by_col) = params.get("by_collection").and_then(|bc| bc.as_object()) {
                    let mut collection_overrides = serde_json::Map::new();
                    for id in collection_ids {
                        if let Some(v) = by_col.get(id) {
                            collection_overrides.insert(id.clone(), v.clone());
                        }
                    }
                    if !collection_overrides.is_empty() {
                        overrides.insert("by_collection".to_string(), serde_json::Value::Object(collection_overrides));
                    }
                }

                if !overrides.is_empty() {
                    plugin_params.insert(plugin_name.clone(), serde_json::Value::Object(overrides));
                }
            }
        }
    }

    if !plugin_params.is_empty() {
        let pp_bytes = serde_json::to_string_pretty(&serde_json::Value::Object(plugin_params))
            .map_err(|e| format!("Failed to serialize plugin params: {}", e))?;
        let _ = zip.start_file("plugin_params.json", options);
        let _ = io::Write::write_all(zip, pp_bytes.as_bytes());
    }
    Ok(())
}

fn finish_zip(zip: zip::ZipWriter<fs::File>, dest_path: &Path) -> Result<u64, AppError> {
    zip.finish()
        .map_err(|e| format!("Failed to finalize ZIP: {}", e))?;
    let meta = fs::metadata(dest_path)
        .map_err(|e| format!("Failed to get ZIP file size: {}", e))?;
    Ok(meta.len())
}

/// Export one case as a `.aaocase` ZIP file.
///
/// # Arguments
///
/// * `case_id` - ID of the case being exported.
/// * `engine_dir` - Where the app keeps its data.
/// * `dest_path` - Where to create the ZIP file.
/// * `on_progress` - Optional callback for progress updates.
/// * `saves` - Optional game saves to bundle into the ZIP.
/// * `include_plugins` - Whether to bundle the case's plugins.
pub fn export_aaocase(
    case_id: u32,
    engine_dir: &Path,
    dest_path: &Path,
    on_progress: Option<&dyn Fn(usize, usize)>,
    saves: Option<&Value>,
    include_plugins: bool,
) -> Result<u64, AppError> {
    let case_dir = engine_dir.join("case").join(case_id.to_string());
    if !case_dir.exists() {
        return Err(format!("Case {} not found", case_id).into());
    }

    let manifest_path = case_dir.join("manifest.json");
    if !manifest_path.exists() {
        return Err(format!("Case {} has no manifest.json", case_id).into());
    }

    let file = fs::File::create(dest_path)
        .map_err(|e| format!("Failed to create ZIP file: {}", e))?;
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);

    // Count the files up front for progress reporting
    let json_files: Vec<&str> = ["manifest.json", "trial_info.json", "trial_data.json"]
        .iter()
        .copied()
        .filter(|name| case_dir.join(name).exists())
        .collect();
    let assets_dir = case_dir.join("assets");
    let asset_files: Vec<_> = if assets_dir.is_dir() {
        fs::read_dir(&assets_dir)
            .map_err(|e| format!("Failed to read assets directory: {}", e))?
            .filter_map(|e| e.ok())
            .filter(|e| e.path().is_file())
            .collect()
    } else {
        Vec::new()
    };

    // Collect default asset paths from the manifest's asset_map.
    // The download pipeline now records every default, including cached or skipped ones.
    let default_files: Vec<String> = {
        let manifest_data = fs::read_to_string(&manifest_path)
            .map_err(|e| format!("Failed to read manifest: {}", e))?;
        let manifest: CaseManifest = serde_json::from_str(&manifest_data)
            .map_err(|e| format!("Failed to parse manifest: {}", e))?;
        let mut defaults: std::collections::HashSet<String> = manifest.asset_map.values()
            .filter(|p| p.starts_with("defaults/"))
            .filter(|p| engine_dir.join(p).is_file())
            .cloned()
            .collect();
        // Also include VFS pointers whose targets are in the set. Dedup may
        // have rewritten manifest entries to the target path, but the engine
        // still needs the pointer path (e.g., charsStill/).
        collect_vfs_pointers_for_export(engine_dir, &mut defaults);
        defaults.into_iter().collect()
    };

    let total = json_files.len() + asset_files.len() + default_files.len();
    let mut completed: usize = 0;

    // Add the JSON metadata files
    for name in &json_files {
        let path = case_dir.join(name);
        let data = fs::read(&path)
            .map_err(|e| format!("Failed to read {}: {}", name, e))?;
        zip.start_file(*name, options)
            .map_err(|e| format!("Failed to add {} to ZIP: {}", name, e))?;
        io::Write::write_all(&mut zip, &data)
            .map_err(|e| format!("Failed to write {} to ZIP: {}", name, e))?;
        completed += 1;
        if let Some(cb) = &on_progress {
            cb(completed, total);
        }
    }

    // Add case-specific assets
    for entry in &asset_files {
        let path = entry.path();
        let path = crate::downloader::vfs::resolve_path(&path, engine_dir, engine_dir);
        let filename = entry.file_name();
        let zip_path = format!("assets/{}", filename.to_string_lossy());
        let data = fs::read(&path)
            .map_err(|e| format!("Failed to read asset {}: {}", zip_path, e))?;
        zip.start_file(&zip_path, options)
            .map_err(|e| format!("Failed to add {} to ZIP: {}", zip_path, e))?;
        io::Write::write_all(&mut zip, &data)
            .map_err(|e| format!("Failed to write {} to ZIP: {}", zip_path, e))?;
        completed += 1;
        if let Some(cb) = &on_progress {
            cb(completed, total);
        }
    }

    // Add shared default assets, such as sprites, backgrounds, music, sounds, and voices
    for default_path in &default_files {
        let full_path = engine_dir.join(default_path);
        let full_path = crate::downloader::vfs::resolve_path(&full_path, engine_dir, engine_dir);
        let data = fs::read(&full_path)
            .map_err(|e| format!("Failed to read default asset {}: {}", default_path, e))?;
        zip.start_file(default_path.as_str(), options)
            .map_err(|e| format!("Failed to add {} to ZIP: {}", default_path, e))?;
        io::Write::write_all(&mut zip, &data)
            .map_err(|e| format!("Failed to write {} to ZIP: {}", default_path, e))?;
        completed += 1;
        if let Some(cb) = &on_progress {
            cb(completed, total);
        }
    }

    // Pull in active plugins from the global pool
    let global_plugins_dir = engine_dir.join("plugins");
    if include_plugins && global_plugins_dir.is_dir() {
        let active_scripts = super::saves::get_active_plugin_scripts_for_case(case_id, engine_dir);
        if !active_scripts.is_empty() {
            // Write a plugin manifest that lists the active scripts
            let manifest = serde_json::json!({ "scripts": active_scripts });
            zip.start_file("plugins/manifest.json", options)
                .map_err(|e| format!("Failed to add plugins/manifest.json: {}", e))?;
            let manifest_json = serde_json::to_string_pretty(&manifest)
                .map_err(|e| format!("Failed to serialize plugins manifest: {}", e))?;
            io::Write::write_all(&mut zip, manifest_json.as_bytes())
                .map_err(|e| format!("Failed to write plugins/manifest.json: {}", e))?;

            // Add each script file
            for script in &active_scripts {
                let src = global_plugins_dir.join(script);
                if src.is_file() {
                    let data = fs::read(&src)
                        .map_err(|e| format!("Failed to read plugin {}: {}", script, e))?;
                    let zip_name = format!("plugins/{}", script);
                    zip.start_file(&zip_name, options)
                        .map_err(|e| format!("Failed to add {}: {}", zip_name, e))?;
                    io::Write::write_all(&mut zip, &data)
                        .map_err(|e| format!("Failed to write {}: {}", zip_name, e))?;
                }
            }

            // Include the plugins assets/ directory when it exists
            let assets_dir = global_plugins_dir.join("assets");
            if assets_dir.is_dir() {
                fn add_assets_to_zip(
                    zip: &mut zip::ZipWriter<fs::File>,
                    dir: &Path,
                    prefix: &str,
                    options: zip::write::SimpleFileOptions,
                ) -> Result<(), AppError> {
                    for entry in fs::read_dir(dir).map_err(|e| format!("Failed to read {}: {}", prefix, e))? {
                        let entry = entry.map_err(|e| format!("Dir entry error: {}", e))?;
                        let path = entry.path();
                        let name = format!("{}/{}", prefix, entry.file_name().to_string_lossy());
                        if path.is_dir() {
                            add_assets_to_zip(zip, &path, &name, options)?;
                        } else if path.is_file() {
                            let data = fs::read(&path)
                                .map_err(|e| format!("Failed to read {}: {}", name, e))?;
                            zip.start_file(&name, options)
                                .map_err(|e| format!("Failed to add {}: {}", name, e))?;
                            io::Write::write_all(zip, &data)
                                .map_err(|e| format!("Failed to write {}: {}", name, e))?;
                        }
                    }
                    Ok(())
                }
                let _ = add_assets_to_zip(&mut zip, &assets_dir, "plugins/assets", options);
            }
        }
    }

    // Include case_config.json when plugins are exported and the file exists
    let case_config_path = case_dir.join("case_config.json");
    if include_plugins && case_config_path.is_file() {
        let data = fs::read(&case_config_path)
            .map_err(|e| format!("Failed to read case_config.json: {}", e))?;
        zip.start_file("case_config.json", options)
            .map_err(|e| format!("Failed to add case_config.json to ZIP: {}", e))?;
        io::Write::write_all(&mut zip, &data)
            .map_err(|e| format!("Failed to write case_config.json to ZIP: {}", e))?;
    }

    write_saves_json(&mut zip, saves, options)?;

    if include_plugins {
        let sequence_titles: Vec<String> = fs::read_to_string(&manifest_path).ok()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
            .and_then(|cm| cm.get("sequence")?.get("title")?.as_str().map(|s| s.to_string()))
            .into_iter()
            .collect();
        let collection_ids: Vec<String> = {
            let collections_data = crate::collections::load_collections(engine_dir);
            let seq_title = sequence_titles.first().map(|s| s.as_str());
            collections_data.collections.iter()
                .filter(|col| col.items.iter().any(|item| match item {
                    crate::collections::CollectionItem::Case { case_id: cid } => *cid == case_id,
                    crate::collections::CollectionItem::Sequence { title } => {
                        seq_title == Some(title.as_str())
                    }
                }))
                .map(|col| col.id.clone())
                .collect()
        };
        write_plugin_params(
            &mut zip,
            engine_dir,
            &[case_id],
            &sequence_titles,
            &collection_ids,
            options,
        )?;
    }

    finish_zip(zip, dest_path)
}

/// Export a collection of cases as one `.aaocase` ZIP file.
///
/// The archive holds every case in the collection, the collection metadata,
/// and the shared default assets.
pub fn export_collection(
    collection: &crate::collections::Collection,
    engine_dir: &Path,
    dest_path: &Path,
    on_progress: Option<&dyn Fn(usize, usize)>,
    saves: Option<&Value>,
    include_plugins: bool,
) -> Result<u64, AppError> {
    // Gather every case ID from the collection items, standalone cases and sequence
    // members alike. For a sequence item, scan the case/ directory for cases whose
    // manifest has a matching sequence title.
    let mut case_ids: Vec<u32> = Vec::new();
    let cases_dir = engine_dir.join("case");
    for item in &collection.items {
        match item {
            crate::collections::CollectionItem::Case { case_id } => {
                if !case_ids.contains(case_id) {
                    case_ids.push(*case_id);
                }
            }
            crate::collections::CollectionItem::Sequence { title } => {
                // Find every case in this sequence
                if let Ok(entries) = fs::read_dir(&cases_dir) {
                    for entry in entries.filter_map(|e| e.ok()) {
                        let manifest_path = entry.path().join("manifest.json");
                        if let Ok(data) = fs::read_to_string(&manifest_path) {
                            if let Ok(manifest) = serde_json::from_str::<CaseManifest>(&data) {
                                if let Some(seq) = &manifest.sequence {
                                    if let Some(seq_title) = seq.get("title").and_then(|t| t.as_str()) {
                                        if seq_title == title && !case_ids.contains(&manifest.case_id) {
                                            case_ids.push(manifest.case_id);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let file = fs::File::create(dest_path)
        .map_err(|e| format!("Failed to create ZIP file: {}", e))?;
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);

    let mut progress = ZipProgress::new(
        1 + count_case_payload_files(engine_dir, &case_ids),
        on_progress,
    );

    // Add collection.json
    let coll_json = serde_json::to_string_pretty(collection)
        .map_err(|e| format!("Failed to serialize collection: {}", e))?;
    zip.start_file("collection.json", options)
        .map_err(|e| format!("Failed to add collection.json: {}", e))?;
    io::Write::write_all(&mut zip, coll_json.as_bytes())
        .map_err(|e| format!("Failed to write collection.json: {}", e))?;
    progress.advance();

    for &case_id in &case_ids {
        write_case_payload(&mut zip, case_id, engine_dir, options, &mut progress)?;
    }

    let seen_defaults = collect_defaults_for_export(engine_dir, &case_ids);
    write_default_assets(&mut zip, engine_dir, &seen_defaults, options, &mut progress);

    write_saves_json(&mut zip, saves, options)?;

    if include_plugins {
        let sequence_titles: Vec<String> = collection.items.iter().filter_map(|item| {
            match item {
                crate::collections::CollectionItem::Sequence { title } => Some(title.clone()),
                _ => None,
            }
        }).collect();
        let collection_ids = vec![collection.id.clone()];
        write_plugin_params(
            &mut zip,
            engine_dir,
            &case_ids,
            &sequence_titles,
            &collection_ids,
            options,
        )?;
    }

    finish_zip(zip, dest_path)
}

/// Helper that recursively adds a directory to a ZIP under a prefix.
/// Export a sequence of cases as one `.aaocase` ZIP file.
pub fn export_sequence(
    case_ids: &[u32],
    sequence_title: &str,
    sequence_list: &Value,
    engine_dir: &Path,
    dest_path: &Path,
    on_progress: Option<&dyn Fn(usize, usize)>,
    saves: Option<&Value>,
    include_plugins: bool,
) -> Result<u64, AppError> {
    let file = fs::File::create(dest_path)
        .map_err(|e| format!("Failed to create ZIP file: {}", e))?;
    let mut zip = zip::ZipWriter::new(file);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);

    let mut progress = ZipProgress::new(
        1 + count_case_payload_files(engine_dir, case_ids),
        on_progress,
    );

    // Add sequence.json
    let seq_json = serde_json::json!({
        "title": sequence_title,
        "list": sequence_list
    });
    zip.start_file("sequence.json", options)
        .map_err(|e| format!("Failed to add sequence.json: {}", e))?;
    let seq_str = serde_json::to_string_pretty(&seq_json)
        .map_err(|e| format!("Failed to serialize sequence.json: {}", e))?;
    io::Write::write_all(&mut zip, seq_str.as_bytes())
        .map_err(|e| format!("Failed to write sequence.json: {}", e))?;
    progress.advance();

    for &case_id in case_ids {
        write_case_payload(&mut zip, case_id, engine_dir, options, &mut progress)?;
    }

    let seen_defaults = collect_defaults_for_export(engine_dir, case_ids);
    write_default_assets(&mut zip, engine_dir, &seen_defaults, options, &mut progress);

    write_saves_json(&mut zip, saves, options)?;

    if include_plugins {
        let sequence_titles = vec![sequence_title.to_string()];
        write_plugin_params(
            &mut zip,
            engine_dir,
            case_ids,
            &sequence_titles,
            &[],
            options,
        )?;
    }

    finish_zip(zip, dest_path)
}
