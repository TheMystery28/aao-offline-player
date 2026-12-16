use std::fs;
use std::io;
use std::path::Path;

use serde::{Serialize, Deserialize};
use serde_json::Value;

use crate::downloader::manifest::CaseManifest;
use crate::error::AppError;

/// Result of importing a `.aaocase` ZIP file.
///
/// Holds the manifest and, when the archive included any, the game saves.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportResult {
    pub manifest: CaseManifest,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub saves: Option<Value>,
    /// Count of default assets listed in the manifest but absent from disk.
    /// A non-zero value means the `.aaocase` was exported without defaults, using the old format.
    #[serde(default)]
    pub missing_defaults: usize,
    /// For multi-case imports (batch or collection), every manifest that was imported.
    /// Empty for single imports.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub batch_manifests: Vec<CaseManifest>,
    /// Collection metadata when the imported archive was a collection.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collection: Option<crate::collections::Collection>,
    /// Sequence metadata when the imported archive was a sequence.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sequence: Option<SequenceInfo>,
    /// For batch imports, the errors reported for cases that failed.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub batch_errors: Vec<String>,
    /// Bytes saved during import by skipping duplicate files.
    #[serde(default)]
    pub dedup_saved_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SequenceInfo {
    pub title: String,
    #[serde(default)]
    pub list: Vec<Value>,
}

/// Return value shared by the import functions.
///
/// Bundles the manifest with the deduplication stats.
#[derive(Debug)]
pub(crate) struct ImportOutput {
    pub(crate) manifest: CaseManifest,
    pub(crate) dedup_saved_bytes: u64,
}

/// Metadata pulled from trial_information.
pub(super) struct ImportedCaseInfo {
    pub(super) id: u32,
    pub(super) title: String,
    pub(super) author: String,
    pub(super) language: String,
    pub(super) format: String,
    pub(super) last_edit_date: u64,
    pub(super) sequence: Option<Value>,
}

/// One match reported by the plugin duplicate checker.
///
/// Records the filename and the location where it was found.
#[derive(Debug, Clone, Serialize)]
pub struct DuplicateMatch {
    pub filename: String,
    pub location: String,
}

/// Result of importing a `.aaosave` ZIP file.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportSaveResult {
    pub saves: serde_json::Value,
    pub metadata: serde_json::Value,
    pub plugins_installed: Vec<u32>,
}

/// Read, modify, and write the global plugin manifest in one pass.
///
/// The closure gets a mutable reference to the parsed JSON, and the manifest is
/// written back once the closure returns `Ok(())`.
pub(super) fn with_global_manifest<F>(engine_dir: &Path, f: F) -> Result<(), AppError>
where F: FnOnce(&mut serde_json::Value) -> Result<(), AppError>
{
    let manifest_path = engine_dir.join("plugins").join("manifest.json");
    if !manifest_path.exists() {
        return Err("No global plugin manifest".to_string().into());
    }
    let text = fs::read_to_string(&manifest_path)
        .map_err(|e| format!("Failed to read manifest: {}", e))?;
    let mut val: serde_json::Value = serde_json::from_str(&text)
        .map_err(|e| format!("Failed to parse manifest: {}", e))?;
    f(&mut val)?;
    let json = serde_json::to_string_pretty(&val)
        .map_err(|e| format!("Failed to serialize JSON: {}", e))?;
    fs::write(&manifest_path, json)
        .map_err(|e| format!("Failed to write manifest: {}", e))?;
    Ok(())
}

/// Pull a text file out of a ZIP archive.
pub(super) fn read_zip_text(archive: &mut zip::ZipArchive<fs::File>, name: &str) -> Result<String, AppError> {
    let mut entry = archive.by_name(name)
        .map_err(|_| format!("ZIP does not contain '{}'. Is this a valid .aaocase file?", name))?;
    let mut contents = String::new();
    io::Read::read_to_string(&mut entry, &mut contents)
        .map_err(|e| format!("Failed to read '{}' from ZIP: {}", name, e))?;
    Ok(contents)
}

/// Add a directory to a ZIP archive, including its subdirectories.
pub(super) fn add_dir_to_zip_recursive(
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
            add_dir_to_zip_recursive(zip, &path, &name, options)?;
        } else if path.is_file() {
            let path = crate::downloader::vfs::resolve_path(&path, dir, dir);
            let data = fs::read(&path)
                .map_err(|e| format!("Failed to read {}: {}", name, e))?;
            zip.start_file(&name, options)
                .map_err(|e| format!("Failed to add {} to ZIP: {}", name, e))?;
            io::Write::write_all(zip, &data)
                .map_err(|e| format!("Failed to write {} to ZIP: {}", name, e))?;
        }
    }
    Ok(())
}
