use std::fs;
use std::path::Path;

use redb::{
    Database, MultimapTableDefinition, ReadableDatabase, ReadableMultimapTable, ReadableTable,
    TableDefinition,
};

use crate::error::AppError;
use super::helpers::{hash_file, normalize_ext};
use crate::downloader::paths::normalize_path;

/// Primary table: relative_path → (file_size, xxh3_hash)
const HASH_BY_PATH: TableDefinition<&str, (u64, u64)> =
    TableDefinition::new("hash_by_path");

/// Secondary lookup table: "{hash}" → relative_path (a multimap).
/// Keyed by content hash so a lookup is O(log n) with no per-candidate comparisons.
const PATHS_BY_HASH: MultimapTableDefinition<&str, &str> =
    MultimapTableDefinition::new("paths_by_hash");

/// Persistent dedup index stored in redb.
/// Holds xxh3 hashes of default and shared assets for O(log n) duplicate
/// lookups without re-reading files from disk.
pub struct DedupIndex {
    db: Database,
}

impl DedupIndex {
    /// Open the index database at `data_dir/dedup_index.redb`, creating it if needed.
    /// A corrupt db file gets deleted and recreated.
    /// A second open in the same process returns an error: redb allows only one
    /// `Database` instance per file per process, so deleting the file here
    /// would corrupt the instance that's already mapped.
    pub fn open(data_dir: &Path) -> Result<Self, AppError> {
        let db_path = data_dir.join("dedup_index.redb");
        match Database::create(&db_path) {
            Ok(db) => Ok(DedupIndex { db }),
            Err(redb::DatabaseError::DatabaseAlreadyOpen) => Err(AppError::Other(format!(
                "Dedup index already open in this process: {}",
                db_path.display()
            ))),
            Err(_) => {
                // Corrupt db (not an already-open one): delete it and retry
                let _ = fs::remove_file(&db_path);
                let db = Database::create(&db_path)
                    .map_err(|e| format!("Failed to create dedup index: {}", e))?;
                Ok(DedupIndex { db })
            }
        }
    }

    /// Add a file to the index.
    /// Inserts into hash_by_path and paths_by_hash in a single transaction.
    pub fn register(&self, relative_path: &str, size: u64, hash: u64) -> Result<(), AppError> {
        let relative_path = normalize_path(relative_path);
        let hash_key = format!("{}", hash);

        let txn = self.db.begin_write()
            .map_err(|e| format!("Failed to begin write: {}", e))?;
        {
            let mut hash_table = txn.open_table(HASH_BY_PATH)
                .map_err(|e| format!("Failed to open hash table: {}", e))?;
            hash_table.insert(&*relative_path, (size, hash))
                .map_err(|e| format!("Failed to insert hash: {}", e))?;

            let mut lookup_table = txn.open_multimap_table(PATHS_BY_HASH)
                .map_err(|e| format!("Failed to open lookup table: {}", e))?;
            lookup_table.insert(&*hash_key, &*relative_path)
                .map_err(|e| format!("Failed to insert lookup: {}", e))?;
        }
        txn.commit().map_err(|e| format!("Failed to commit: {}", e))?;
        Ok(())
    }

    /// Register several files in the index within one transaction.
    /// Faster than calling register() once per file.
    pub fn register_batch(&self, entries: &[(&str, u64, u64)]) -> Result<(), AppError> {
        if entries.is_empty() {
            return Ok(());
        }
        let txn = self.db.begin_write()?;
        {
            let mut hash_table = txn.open_table(HASH_BY_PATH)?;
            let mut lookup_table = txn.open_multimap_table(PATHS_BY_HASH)?;
            for &(path, size, hash) in entries {
                let normalized = normalize_path(path);
                let hash_key = format!("{}", hash);
                hash_table.insert(&*normalized, (size, hash))?;
                lookup_table.insert(&*hash_key, &*normalized)?;
            }
        }
        txn.commit()?;
        Ok(())
    }

    /// Drop a file from the index.
    /// Reads the old entry for its hash, then removes it from both tables.
    pub fn unregister(&self, relative_path: &str) -> Result<(), AppError> {
        let relative_path = normalize_path(relative_path);
        let old_entry = {
            let txn = self.db.begin_read()?;
            match txn.open_table(HASH_BY_PATH) {
                Ok(table) => table.get(&*relative_path)?.map(|v| v.value()),
                Err(_) => None,
            }
        };

        if let Some((_size, hash)) = old_entry {
            let hash_key = format!("{}", hash);
            let txn = self.db.begin_write()?;
            {
                let mut hash_table = txn.open_table(HASH_BY_PATH)?;
                let _ = hash_table.remove(&*relative_path);
                let mut lookup_table = txn.open_multimap_table(PATHS_BY_HASH)?;
                let _ = lookup_table.remove(&*hash_key, &*relative_path);
            }
            txn.commit()?;
        }
        Ok(())
    }

    /// Find any file in the index with the given content hash.
    /// Prefers defaults/ matches over case/ ones, and returns None when nothing matches.
    /// When `exclude` is given, that exact path is skipped (to avoid self-matches).
    ///
    /// Wrapped in catch_unwind because redb may panic on corrupt data (types.rs
    /// unwrap on UTF-8 decode). Dedup is a cache, so a read failure just means
    /// "no match"; it isn't fatal.
    pub fn find_by_hash(&self, hash: u64, exclude: Option<&str>) -> Option<String> {
        let exclude_owned = exclude.map(|s| s.to_string());
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let hash_key = format!("{}", hash);
            let txn = self.db.begin_read().ok()?;
            let table = txn.open_multimap_table(PATHS_BY_HASH).ok()?;
            let candidates = table.get(&*hash_key).ok()?;

            let mut best: Option<String> = None;
            for candidate in candidates.flatten() {
                let path = candidate.value().to_string();
                if let Some(ref excl) = exclude_owned {
                    if path == *excl {
                        continue;
                    }
                }
                if path.starts_with("defaults/") {
                    return Some(path);
                }
                if best.is_none() {
                    best = Some(path);
                }
            }
            best
        }))
        .unwrap_or(None)
    }

    /// Scan a directory and register files that aren't in the db yet.
    /// Runs on first run or whenever the index is out of date.
    /// Returns how many files were newly registered.
    pub fn scan_and_register(&self, data_dir: &Path, prefix: &str) -> Result<usize, AppError> {
        let dir = data_dir.join(prefix);
        if !dir.is_dir() {
            return Ok(0);
        }
        let mut pending: Vec<(String, u64, u64)> = Vec::new();
        Self::collect_unregistered(&dir, data_dir, &self.db, &mut pending)?;
        let count = pending.len();
        if !pending.is_empty() {
            let refs: Vec<(&str, u64, u64)> = pending.iter()
                .map(|(p, s, h)| (p.as_str(), *s, *h))
                .collect();
            self.register_batch(&refs)?;
        }
        Ok(count)
    }

    fn collect_unregistered(
        dir: &Path,
        base_dir: &Path,
        db: &Database,
        pending: &mut Vec<(String, u64, u64)>,
    ) -> Result<(), AppError> {
        let read_dir = match fs::read_dir(dir) {
            Ok(rd) => rd,
            Err(_) => return Ok(()),
        };
        for entry in read_dir.flatten() {
            let path = entry.path();
            if path.is_dir() {
                Self::collect_unregistered(&path, base_dir, db, pending)?;
            } else if path.is_file() {
                if path.file_name()
                    .and_then(|n| n.to_str())
                    .is_some_and(|n| n.ends_with(".part"))
                {
                    continue; // Crash leftovers aren't assets
                }
                let relative = match path.strip_prefix(base_dir) {
                    Ok(r) => normalize_path(&r.to_string_lossy()),
                    Err(_) => continue,
                };

                let already_exists = {
                    let txn = db.begin_read()?;
                    match txn.open_table(HASH_BY_PATH) {
                        Ok(table) => table.get(&*relative)?.is_some(),
                        Err(_) => false,
                    }
                };

                if already_exists {
                    continue;
                }

                // For a VFS pointer, hash its target rather than the 50-byte pointer text
                let (actual_path, actual_size) = if let Some(target_rel) = crate::downloader::vfs::read_vfs_pointer(&path) {
                    let target = base_dir.join(&target_rel);
                    match target.metadata() {
                        Ok(m) if m.len() > 0 => (target, m.len()),
                        _ => continue, // Broken pointer: skip
                    }
                } else {
                    let size = match path.metadata() {
                        Ok(m) => m.len(),
                        Err(_) => continue,
                    };
                    (path.clone(), size)
                };
                let hash = match hash_file(&actual_path) {
                    Ok(h) => h,
                    Err(_) => continue,
                };
                pending.push((relative.to_string(), actual_size, hash));
            }
        }
        Ok(())
    }

    /// Scan every case asset directory and register files that aren't indexed yet.
    /// Keys look like `case/{id}/assets/{filename}`; this migrates pre-existing downloads.
    pub fn scan_and_register_cases(&self, data_dir: &Path) -> Result<usize, AppError> {
        let cases_dir = data_dir.join("case");
        if !cases_dir.is_dir() {
            return Ok(0);
        }
        let mut count = 0;
        let entries = fs::read_dir(&cases_dir)?;
        for entry in entries.flatten() {
            let case_dir = entry.path();
            if !case_dir.is_dir() {
                continue;
            }
            let case_id = match case_dir.file_name().and_then(|n| n.to_str()) {
                Some(name) => match name.parse::<u32>() {
                    Ok(id) => id,
                    Err(_) => continue,
                },
                None => continue,
            };
            let assets_dir = case_dir.join("assets");
            if !assets_dir.is_dir() {
                continue;
            }
            let files = match fs::read_dir(&assets_dir) {
                Ok(rd) => rd,
                Err(_) => continue,
            };

            // Batch: gather existing keys in one read transaction
            let file_entries: Vec<_> = files.flatten()
                .filter(|e| e.path().is_file())
                .filter(|e| {
                    !e.path()
                        .file_name()
                        .and_then(|n| n.to_str())
                        .is_some_and(|n| n.ends_with(".part"))
                })
                .collect();
            let existing_keys: std::collections::HashSet<String> = {
                let txn = self.db.begin_read()?;
                match txn.open_table(HASH_BY_PATH) {
                    Ok(table) => {
                        let mut set = std::collections::HashSet::new();
                        for fe in &file_entries {
                            if let Some(name) = fe.path().file_name().and_then(|n| n.to_str()) {
                                let key = crate::downloader::asset_paths::case_asset(case_id, name);
                                if table.get(&*key).ok().flatten().is_some() {
                                    set.insert(key);
                                }
                            }
                        }
                        set
                    }
                    Err(_) => std::collections::HashSet::new(),
                }
            };

            // Gather the new entries to register
            let mut pending: Vec<(String, u64, u64)> = Vec::new();
            for file_entry in &file_entries {
                let path = file_entry.path();
                let filename = match path.file_name().and_then(|n| n.to_str()) {
                    Some(n) => n.to_string(),
                    None => continue,
                };
                let reg_key = crate::downloader::asset_paths::case_asset(case_id, &filename);
                if existing_keys.contains(&reg_key) {
                    continue;
                }
                let size = match path.metadata() {
                    Ok(m) => m.len(),
                    Err(_) => continue,
                };
                let hash = match hash_file(&path) {
                    Ok(h) => h,
                    Err(_) => continue,
                };
                pending.push((reg_key, size, hash));
            }

            // One batch write per case
            if !pending.is_empty() {
                let batch: Vec<(&str, u64, u64)> = pending.iter()
                    .map(|(k, s, h)| (k.as_str(), *s, *h))
                    .collect();
                self.register_batch(&batch)?;
                count += pending.len();
            }
        }
        Ok(count)
    }

    /// Remove every entry whose path starts with the given prefix.
    /// Uses a sorted B-tree range scan and returns how many entries were removed.
    pub fn unregister_prefix(&self, prefix: &str) -> Result<usize, AppError> {
        // Gather the entries to remove in a read transaction.
        // Wrapped in catch_unwind because redb may panic on corrupt data.
        let prefix_owned = prefix.to_string();
        let to_remove: Vec<(String, u64)> = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let txn = self.db.begin_read().ok()?;
            let table = txn.open_table(HASH_BY_PATH).ok()?;
            let mut entries = Vec::new();
            if let Ok(range) = table.range(prefix_owned.as_str()..) {
                for item in range.flatten() {
                    let path = item.0.value().to_string();
                    if !path.starts_with(&prefix_owned) {
                        break;
                    }
                    let (_size, hash) = item.1.value();
                    entries.push((path, hash));
                }
            }
            Some(entries)
        }))
        .ok()
        .flatten()
        .unwrap_or_default();

        if to_remove.is_empty() {
            return Ok(0);
        }

        // Remove them in a write transaction
        let txn = self.db.begin_write()
            .map_err(|e| format!("Failed to begin write: {}", e))?;
        {
            let mut hash_table = txn.open_table(HASH_BY_PATH)
                .map_err(|e| format!("Failed to open hash table: {}", e))?;
            let mut lookup_table = txn.open_multimap_table(PATHS_BY_HASH)
                .map_err(|e| format!("Failed to open lookup table: {}", e))?;
            for (path, hash) in &to_remove {
                let _ = hash_table.remove(&**path);
                let hash_key = format!("{}", hash);
                let _ = lookup_table.remove(&*hash_key, &**path);
            }
        }
        txn.commit().map_err(|e| format!("Failed to commit: {}", e))?;
        Ok(to_remove.len())
    }

    /// Query every case asset entry in the index.
    /// Gives back `(case_id, filename, size, ext, hash)` for every `case/*/assets/*` entry.
    ///
    /// Wrapped in catch_unwind because redb may panic on corrupt data.
    pub fn query_case_assets(&self) -> Result<Vec<(u32, String, u64, String, u64)>, AppError> {
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let txn = self.db.begin_read().ok()?;
            let table = txn.open_table(HASH_BY_PATH).ok()?;

            let mut result = Vec::new();
            if let Ok(range) = table.range("case/"..) {
                for item in range.flatten() {
                    let path = item.0.value().to_string();
                    if !path.starts_with("case/") {
                        break;
                    }
                    let parts: Vec<&str> = path.splitn(4, '/').collect();
                    if parts.len() < 4 || parts[2] != "assets" {
                        continue;
                    }
                    let case_id = match parts[1].parse::<u32>() {
                        Ok(id) => id,
                        Err(_) => continue,
                    };
                    let filename = parts[3].to_string();
                    let (size, hash) = item.1.value();
                    let ext = Path::new(&filename)
                        .extension()
                        .and_then(|e| e.to_str())
                        .map(normalize_ext)
                        .unwrap_or_default();
                    result.push((case_id, filename, size, ext, hash));
                }
            }
            Some(result)
        }))
        .ok()
        .flatten()
        .map(Ok)
        .unwrap_or(Ok(Vec::new()))
    }
}
