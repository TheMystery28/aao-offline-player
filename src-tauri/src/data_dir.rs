//! Where desktop builds keep user data, and how a library left in another folder is found.

use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::AppError;

/// Data folder created beside an AppImage.
pub const APPIMAGE_DATA_DIR: &str = "aao-data";
const DATA_OVERRIDE_VAR: &str = "AAO_DATA_DIR";
const LOG_LINE_PREFIX: &str = "Data directory: ";

/// Everything the location depends on, gathered by the caller so resolution stays testable.
pub struct Environment {
    pub data_override: Option<String>,
    pub appimage: Option<PathBuf>,
    pub appdir: Option<PathBuf>,
    pub exe: PathBuf,
    pub windows: bool,
    /// `resource_dir/engine`.
    pub resource_engine: PathBuf,
    /// `app_local_data_dir/engine`.
    pub profile_dir: PathBuf,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Locations {
    pub engine_dir: PathBuf,
    pub data_dir: PathBuf,
    /// A portable build could not write beside itself and uses the user profile.
    pub profile_fallback: bool,
    /// The engine files must be refreshed from the copy embedded in the binary.
    pub extract_engine: bool,
}

/// Pick the engine and data folders, creating the data folder and proving it is writable.
pub fn resolve(env: &Environment) -> Result<Locations, AppError> {
    let located = |engine: &Path, data: &Path, profile_fallback| Locations {
        engine_dir: engine.to_path_buf(),
        data_dir: data.to_path_buf(),
        profile_fallback,
        extract_engine: env.windows,
    };

    if let Some(value) = env.data_override.as_deref().filter(|v| !v.is_empty()) {
        let dir = Path::new(value);
        if !dir.is_absolute() {
            return Err(format!("{DATA_OVERRIDE_VAR} must be an absolute path, got \"{value}\"").into());
        }
        probe(dir).map_err(|e| unusable(dir, DATA_OVERRIDE_VAR, &e))?;
        return Ok(located(&env.resource_engine, dir, false));
    }

    let portable = if env.windows {
        Some(env.resource_engine.clone())
    } else {
        env.appimage_data_dir()
    };
    if let Some(dir) = &portable {
        if probe(dir).is_ok() {
            return Ok(located(&env.resource_engine, dir, false));
        }
    }

    let dir = &env.profile_dir;
    probe(dir).map_err(|e| unusable(dir, "the user profile", &e))?;
    // A read-only Windows folder cannot take engine updates either, so the engine moves too.
    let engine = if env.windows { dir } else { &env.resource_engine };
    Ok(located(engine, dir, portable.is_some()))
}

impl Environment {
    /// `aao-data` beside the AppImage. `APPIMAGE` is ignored unless this executable runs from
    /// `APPDIR`, because another AppImage that launched us passes its own variables on.
    fn appimage_data_dir(&self) -> Option<PathBuf> {
        let (appimage, appdir) = (self.appimage.as_ref()?, self.appdir.as_ref()?);
        if !self.exe.starts_with(appdir) {
            return None;
        }
        Some(appimage.parent()?.join(APPIMAGE_DATA_DIR))
    }
}

fn unusable(dir: &Path, chosen_by: &str, error: &std::io::Error) -> AppError {
    format!("Cannot write to the data folder {} (chosen by {chosen_by}): {error}", dir.display()).into()
}

/// Create `dir` if needed and prove a file can be written in it.
pub fn probe(dir: &Path) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    let file = dir.join(format!(".write_probe-{}", std::process::id()));
    fs::write(&file, b"")?;
    fs::remove_file(file)
}

/// Number of downloaded cases in a data folder.
pub fn case_count(data_dir: &Path) -> usize {
    fs::read_dir(data_dir.join("case"))
        .map(|entries| {
            entries
                .flatten()
                .filter(|e| e.path().join("manifest.json").is_file())
                .count()
        })
        .unwrap_or(0)
}

/// Whether a data folder holds anything the user would miss: a case, collection or plugin.
pub fn has_library(data_dir: &Path) -> bool {
    let non_empty = |file: &str, key: &str| {
        fs::read_to_string(data_dir.join(file))
            .ok()
            .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
            .is_some_and(|json| match &json[key] {
                serde_json::Value::Array(a) => !a.is_empty(),
                serde_json::Value::Object(o) => !o.is_empty(),
                _ => false,
            })
    };
    case_count(data_dir) > 0
        || non_empty("collections.json", "collections")
        || non_empty("plugins/manifest.json", "plugins")
        || non_empty("plugins/manifest.json", "scripts")
}

/// Same folder, following links where the paths exist.
pub fn same_dir(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

/// Data folders that earlier launches wrote to the app log, most recent first.
/// Releases before the library record only left this trace.
pub fn logged_data_dirs(log_dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(log_dir) else {
        return Vec::new();
    };
    let mut logs: Vec<(std::time::SystemTime, PathBuf)> = entries
        .flatten()
        .filter(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            name.starts_with("aao-offline-player") && name.ends_with(".log")
        })
        .filter_map(|e| Some((e.metadata().ok()?.modified().ok()?, e.path())))
        .collect();
    logs.sort();

    let mut dirs: Vec<PathBuf> = Vec::new();
    for (_, log) in logs {
        let Ok(bytes) = fs::read(log) else { continue };
        for line in String::from_utf8_lossy(&bytes).lines() {
            if let Some((_, path)) = line.split_once(LOG_LINE_PREFIX) {
                let path = PathBuf::from(path.trim_end());
                dirs.retain(|known| known != &path);
                dirs.push(path);
            }
        }
    }
    dirs.reverse();
    dirs
}

/// An import that has started and not finished.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PendingImport {
    pub source: PathBuf,
    pub destination: PathBuf,
    pub move_files: bool,
    pub take_config: bool,
}

/// `known_libraries.json`: the data folders this user has run the app from.
#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct LibraryRecord {
    /// Most recently used first.
    pub libraries: Vec<PathBuf>,
    /// Folders that started without a library and have not answered the offer yet.
    pub offer_pending: Vec<PathBuf>,
    pub pending_import: Option<PendingImport>,
}

impl LibraryRecord {
    pub fn load(file: &Path) -> Self {
        fs::read_to_string(file)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, file: &Path) -> Result<(), AppError> {
        crate::utils::write_atomic(file, serde_json::to_string_pretty(self)?.as_bytes())?;
        Ok(())
    }

    /// Record a launch from `current`. A folder seen for the first time without a library,
    /// while one exists elsewhere, is marked to receive the offer.
    pub fn note_start(&mut self, current: &Path, others: &[PathBuf]) {
        let known = self.libraries.iter().any(|dir| dir == current);
        if !known && !has_library(current) && self.find_elsewhere(current, others).is_some() {
            self.offer_pending.push(current.to_path_buf());
        }
        self.libraries.retain(|dir| dir != current);
        self.libraries.insert(0, current.to_path_buf());
    }

    /// Stop offering a library to `current`.
    pub fn answer_offer(&mut self, current: &Path) {
        self.offer_pending.retain(|dir| dir != current);
    }

    /// The library to offer `current`: the most recently used one elsewhere, then `others`.
    pub fn offer(&self, current: &Path, others: &[PathBuf]) -> Option<PathBuf> {
        if !self.offer_pending.iter().any(|dir| dir == current) {
            return None;
        }
        self.find_elsewhere(current, others)
    }

    fn find_elsewhere(&self, current: &Path, others: &[PathBuf]) -> Option<PathBuf> {
        self.libraries
            .iter()
            .chain(others)
            .find(|dir| !same_dir(dir, current) && has_library(dir))
            .cloned()
    }
}

#[cfg(test)]
mod tests;
