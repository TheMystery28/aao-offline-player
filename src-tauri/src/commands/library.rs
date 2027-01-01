//! Commands for the library location: what is in use, and importing one from elsewhere.

use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::State;

use crate::app_state::{AppPaths, MutableConfig};
use crate::data_dir::{self, LibraryRecord, PendingImport};
use crate::error::AppError;
use crate::library_import::{self, ImportOptions, ImportSummary};

/// Library bookkeeping. Without a record file (mobile and development builds) the
/// launcher shows no location features.
#[derive(Default)]
pub struct LibraryState {
    pub record_file: Option<PathBuf>,
    /// Libraries known from somewhere other than the record.
    pub other_dirs: Vec<PathBuf>,
    pub profile_fallback: bool,
    /// Serialises read-modify-write of the record file.
    pub lock: Mutex<()>,
}

impl LibraryState {
    fn update(&self, change: impl FnOnce(&mut LibraryRecord)) -> Result<(), AppError> {
        let Some(file) = &self.record_file else { return Ok(()) };
        let _guard = self.lock.lock().map_err(|e| e.to_string())?;
        let mut record = LibraryRecord::load(file);
        change(&mut record);
        record.save(file)
    }
}

#[derive(Serialize)]
pub struct Offer {
    path: String,
    cases: usize,
    can_move: bool,
    /// An import from this folder started and did not finish.
    resume: bool,
    move_files: bool,
    from_offer: bool,
}

#[derive(Serialize)]
pub struct LibraryStatus {
    supported: bool,
    data_dir: String,
    profile_fallback: bool,
    offer: Option<Offer>,
}

#[derive(Clone, Serialize)]
pub struct ImportProgress {
    completed: usize,
    total: usize,
}

#[tauri::command]
pub fn get_library_status(
    paths: State<'_, AppPaths>,
    library: State<'_, LibraryState>,
) -> Result<LibraryStatus, AppError> {
    let current = &paths.data_dir;
    let offer = library.record_file.as_ref().and_then(|file| {
        let record = LibraryRecord::load(file);
        let (path, pending) = match &record.pending_import {
            Some(p) if &p.destination == current && p.source.is_dir() => (p.source.clone(), Some(p)),
            _ => (record.offer(current, &library.other_dirs)?, None),
        };
        Some(Offer {
            cases: data_dir::case_count(&path),
            can_move: data_dir::probe(&path).is_ok(),
            resume: pending.is_some(),
            move_files: pending.is_some_and(|p| p.move_files),
            from_offer: pending.map_or(true, |p| p.take_config),
            path: path.to_string_lossy().into_owned(),
        })
    });
    Ok(LibraryStatus {
        supported: library.record_file.is_some(),
        data_dir: current.to_string_lossy().into_owned(),
        profile_fallback: library.profile_fallback,
        offer,
    })
}

/// Stop offering a library to this folder, including an unfinished import.
#[tauri::command]
pub fn dismiss_library_offer(
    paths: State<'_, AppPaths>,
    library: State<'_, LibraryState>,
) -> Result<(), AppError> {
    library.update(|record| {
        record.answer_offer(&paths.data_dir);
        record.pending_import = None;
    })
}

/// Merge the library in `source` into the one in use. `from_offer` also takes the
/// source's launcher settings, because the current folder had none of its own.
#[tauri::command]
pub async fn import_library(
    paths: State<'_, AppPaths>,
    library: State<'_, LibraryState>,
    config: State<'_, MutableConfig>,
    source: String,
    move_files: bool,
    from_offer: bool,
    on_event: Channel<ImportProgress>,
) -> Result<ImportSummary, AppError> {
    let destination = paths.data_dir.clone();
    let source = library_import::library_root(&PathBuf::from(source))
        .ok_or_else(|| AppError::from("No library was found in that folder.".to_string()))?;
    library_import::reject_overlap(&source, &destination)?;

    library.update(|record| {
        record.pending_import = Some(PendingImport {
            source: source.clone(),
            destination: destination.clone(),
            move_files,
            take_config: from_offer,
        });
    })?;

    let dedup_index = paths.dedup_index.clone();
    let data_dir = destination.clone();
    let summary = tokio::task::spawn_blocking(move || -> Result<ImportSummary, AppError> {
        let mut last_sent = Instant::now();
        let summary = library_import::import_library(
            &source,
            &data_dir,
            ImportOptions { move_files, take_config: from_offer },
            &mut |completed, total| {
                if completed == total || last_sent.elapsed() >= Duration::from_millis(100) {
                    last_sent = Instant::now();
                    on_event.send(ImportProgress { completed, total }).ok();
                }
            },
        )?;
        if let Some(index) = dedup_index {
            index.scan_and_register(&data_dir, "defaults")?;
            index.scan_and_register_cases(&data_dir)?;
        }
        Ok(summary)
    })
    .await
    .map_err(|e| format!("Import task failed: {e}"))??;

    *config.0.lock().map_err(|e| e.to_string())? = crate::config::load_config(&destination);
    paths.storage_cache.invalidate();
    library.update(|record| {
        record.pending_import = None;
        record.answer_offer(&destination);
    })?;
    Ok(summary)
}
