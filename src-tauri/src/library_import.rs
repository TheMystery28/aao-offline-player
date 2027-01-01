//! Bring a library from another data folder into the current one.
//!
//! The operation is a merge: a file or registry entry already in the destination is never
//! replaced, so an empty destination and a populated one follow the same path, and running
//! it again after an interruption is safe.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use serde_json::{Map, Value};

use crate::data_dir::{has_library, APPIMAGE_DATA_DIR};
use crate::downloader::asset_paths::{DATA_DIRS, ENGINE_CONFIG_FILE};
use crate::error::AppError;

const PLUGIN_MANIFEST: &str = "plugins/manifest.json";
const COLLECTIONS: &str = "collections.json";
const SAVES: &str = "saves_backup.json";
const CONFIG: &str = "config.json";

#[derive(Debug, Clone, Copy, Default)]
pub struct ImportOptions {
    /// Remove each file from the source once the destination has it.
    pub move_files: bool,
    /// Replace the destination's launcher settings with the source's.
    pub take_config: bool,
}

#[derive(Debug, Default, PartialEq, Eq, serde::Serialize)]
pub struct ImportSummary {
    pub imported: usize,
    /// Files the destination already had, left untouched on both sides.
    pub kept: usize,
}

/// The data folder a user-picked folder stands for: an app folder or the data folder itself.
pub fn library_root(picked: &Path) -> Option<PathBuf> {
    [picked.join("engine"), picked.join(APPIMAGE_DATA_DIR), picked.to_path_buf()]
        .into_iter()
        .find(|dir| has_library(dir))
}

pub fn import_library(
    source: &Path,
    destination: &Path,
    options: ImportOptions,
    progress: &mut dyn FnMut(usize, usize),
) -> Result<ImportSummary, AppError> {
    fs::create_dir_all(destination)?;
    reject_overlap(source, destination)?;

    let mut wanted = Vec::new();
    let mut summary = ImportSummary::default();
    for top in DATA_DIRS {
        collect(source, Path::new(top), destination, &mut wanted, &mut summary.kept)?;
    }

    for (done, relative) in wanted.iter().enumerate() {
        transfer(&source.join(relative), &destination.join(relative), options.move_files)?;
        progress(done + 1, wanted.len());
    }
    summary.imported = wanted.len();

    merge_registries(source, destination, options)?;
    if options.move_files {
        // Interrupted downloads are never worth moving and would keep their folders alive.
        crate::downloader::cleanup::remove_part_files(source);
        for top in DATA_DIRS {
            remove_empty_dirs(&source.join(top));
        }
    }
    Ok(summary)
}

pub fn reject_overlap(source: &Path, destination: &Path) -> Result<(), AppError> {
    let source = fs::canonicalize(source)?;
    let destination = fs::canonicalize(destination)?;
    if source.starts_with(&destination) || destination.starts_with(&source) {
        return Err("The chosen folder and the current library contain one another.".to_string().into());
    }
    Ok(())
}

fn is_transient(name: &str) -> bool {
    name.ends_with(".part") || name.starts_with('.')
}

/// Gather the files under `relative` that the destination lacks. Links are not followed.
fn collect(
    source: &Path,
    relative: &Path,
    destination: &Path,
    wanted: &mut Vec<PathBuf>,
    kept: &mut usize,
) -> Result<(), AppError> {
    let entries = match fs::read_dir(source.join(relative)) {
        Ok(entries) => entries,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e.into()),
    };
    for entry in entries {
        let entry = entry?;
        let name = entry.file_name();
        let relative = relative.join(&name);
        let kind = entry.file_type()?;
        if kind.is_dir() {
            collect(source, &relative, destination, wanted, kept)?;
        } else if kind.is_file()
            && !is_transient(&name.to_string_lossy())
            && relative != Path::new(PLUGIN_MANIFEST)
        {
            if destination.join(&relative).exists() {
                *kept += 1;
            } else {
                wanted.push(relative);
            }
        }
    }
    Ok(())
}

fn part_path(target: &Path) -> PathBuf {
    let mut name = target.as_os_str().to_owned();
    name.push(".part");
    PathBuf::from(name)
}

/// Move or copy one file so that `to` only ever appears complete.
fn transfer(from: &Path, to: &Path, move_file: bool) -> Result<(), AppError> {
    if let Some(parent) = to.parent() {
        fs::create_dir_all(parent)?;
    }
    if move_file {
        match fs::rename(from, to) {
            Ok(()) => return Ok(()),
            Err(e) if e.kind() == ErrorKind::CrossesDevices => {}
            Err(e) => return Err(e.into()),
        }
    }
    let part = part_path(to);
    fs::copy(from, &part)?;
    fs::rename(&part, to)?;
    if move_file {
        fs::remove_file(from)?;
    }
    Ok(())
}

fn read_json(path: &Path) -> Result<Option<Value>, AppError> {
    match fs::read_to_string(path) {
        Ok(text) => Ok(Some(serde_json::from_str(&text)?)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

fn write_json(path: &Path, value: &Value) -> Result<(), AppError> {
    crate::utils::write_atomic(path, serde_json::to_string_pretty(value)?.as_bytes())?;
    Ok(())
}

/// Add every key of `from` that `into` lacks, descending into objects both sides have.
fn merge_objects(into: &mut Value, from: &Value) {
    let (Some(into), Some(from)) = (into.as_object_mut(), from.as_object()) else {
        return;
    };
    for (key, value) in from {
        match into.get_mut(key) {
            Some(existing) => merge_objects(existing, value),
            None => {
                into.insert(key.clone(), value.clone());
            }
        }
    }
}

/// Append the entries of `from[key]` whose identity is new to `into[key]`.
fn merge_arrays(into: &mut Value, from: &Value, key: &str, identity: fn(&Value) -> &Value) {
    let Some(incoming) = from[key].as_array() else { return };
    if !into[key].is_array() {
        into[key] = Value::Array(Vec::new());
    }
    let Some(existing) = into[key].as_array_mut() else { return };
    for item in incoming {
        if !existing.iter().any(|have| identity(have) == identity(item)) {
            existing.push(item.clone());
        }
    }
}

/// The source plugin manifest in the current format, converted on a copy so a source that
/// is only being copied is never rewritten.
fn source_plugin_manifest(source: &Path, destination: &Path) -> Result<Option<Value>, AppError> {
    let path = source.join(PLUGIN_MANIFEST);
    if !path.is_file() {
        return Ok(None);
    }
    let scratch = destination.join(".import_scratch");
    fs::create_dir_all(scratch.join("plugins"))?;
    let converted = fs::copy(&path, scratch.join(PLUGIN_MANIFEST))
        .map_err(AppError::from)
        .and_then(|_| crate::importer::migrate_global_manifest(&scratch))
        .and_then(|_| read_json(&scratch.join(PLUGIN_MANIFEST)));
    fs::remove_dir_all(&scratch)?;
    converted
}

fn merge_registries(source: &Path, destination: &Path, options: ImportOptions) -> Result<(), AppError> {
    let merge = |name: &str, incoming: Option<Value>, combine: fn(&mut Value, &Value)| -> Result<(), AppError> {
        let Some(incoming) = incoming else { return Ok(()) };
        let target = destination.join(name);
        let mut current = read_json(&target)?.unwrap_or_else(|| Value::Object(Map::new()));
        combine(&mut current, &incoming);
        write_json(&target, &current)
    };

    merge(COLLECTIONS, read_json(&source.join(COLLECTIONS))?, |into, from| {
        merge_arrays(into, from, "collections", |c| &c["id"]);
    })?;
    if destination.join(PLUGIN_MANIFEST).is_file() {
        crate::importer::migrate_global_manifest(destination)?;
    }
    merge(PLUGIN_MANIFEST, source_plugin_manifest(source, destination)?, |into, from| {
        merge_arrays(into, from, "scripts", |s| s);
        if !into["plugins"].is_object() {
            into["plugins"] = Value::Object(Map::new());
        }
        merge_objects(&mut into["plugins"], &from["plugins"]);
    })?;
    merge(SAVES, read_json(&source.join(SAVES))?, merge_objects)?;
    merge(ENGINE_CONFIG_FILE, read_json(&source.join(ENGINE_CONFIG_FILE))?, merge_objects)?;

    let config = source.join(CONFIG);
    if options.take_config && config.is_file() {
        let part = part_path(&destination.join(CONFIG));
        fs::copy(&config, &part)?;
        fs::rename(part, destination.join(CONFIG))?;
    }

    if options.move_files {
        for name in [COLLECTIONS, PLUGIN_MANIFEST, SAVES, ENGINE_CONFIG_FILE, CONFIG] {
            match fs::remove_file(source.join(name)) {
                Ok(()) => {}
                Err(e) if e.kind() == ErrorKind::NotFound => {}
                Err(e) => return Err(e.into()),
            }
        }
    }
    Ok(())
}

fn remove_empty_dirs(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        if entry.file_type().is_ok_and(|t| t.is_dir()) {
            remove_empty_dirs(&entry.path());
        }
    }
    // Fails on a folder that still holds something, which is what keeps it.
    let _ = fs::remove_dir(dir);
}

#[cfg(test)]
mod tests;
