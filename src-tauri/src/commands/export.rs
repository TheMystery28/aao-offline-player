//! Commands that export cases and sequences to external files.
//!
//! Exports downloaded cases as `.aaocase` ZIP archives that can be shared
//! with other people or kept as backups, and also exports game saves as
//! `.aaosave` files.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::ipc::Channel;
use tauri::State;

use crate::app_state::AppPaths;
use crate::collections as coll;
use crate::downloader::asset_downloader::DownloadEvent;
use crate::error::AppError;
use crate::importer;

/// Resolve the export destination. On Android, content:// URIs need a temp file.
fn resolve_export_path(dest_path: &str, data_dir: &Path) -> (PathBuf, Option<String>) {
    if dest_path.starts_with("content://") {
        let temp = data_dir.join("_export_temp.aaocase");
        (temp, Some(dest_path.to_string()))
    } else {
        (PathBuf::from(dest_path), None)
    }
}

fn send_export_progress(
    on_event: &Channel<DownloadEvent>,
    last_percent: &AtomicU64,
    phase: &str,
    completed: u64,
    total: u64,
) {
    let clamped = completed.min(total);
    let percent = if total > 0 {
        ((clamped as u128 * 100) / total as u128) as u64
    } else {
        0
    };
    let is_final = total > 0 && clamped >= total;
    let previous = last_percent.swap(percent, Ordering::Relaxed);
    if previous == u64::MAX || is_final || percent != previous {
        let _ = on_event.send(DownloadEvent::ExportProgress {
            phase: phase.to_string(),
            completed,
            total,
        });
    }
}

fn copy_stream_with_progress<R: Read, W: Write>(
    reader: &mut R,
    writer: &mut W,
    total: u64,
    on_progress: &mut dyn FnMut(u64, u64),
) -> Result<u64, AppError> {
    let mut buffer = vec![0u8; 256 * 1024];
    let mut copied = 0u64;
    on_progress(0, total);
    loop {
        let read = reader
            .read(&mut buffer)
            .map_err(|e| format!("Failed to read temp export: {}", e))?;
        if read == 0 {
            break;
        }
        writer
            .write_all(&buffer[..read])
            .map_err(|e| format!("Failed to write to content URI: {}", e))?;
        copied += read as u64;
        on_progress(copied, total);
    }
    writer
        .flush()
        .map_err(|e| format!("Failed to flush content URI: {}", e))?;
    Ok(copied)
}

fn write_to_content_uri<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    export_path: &Path,
    uri: &str,
    on_event: &Channel<DownloadEvent>,
) -> Result<(), AppError> {
    use tauri_plugin_fs::FsExt;

    let result = (|| -> Result<(), AppError> {
        let mut source = fs::File::open(export_path)
            .map_err(|e| format!("Failed to read temp export: {}", e))?;
        let total = source
            .metadata()
            .map_err(|e| format!("Failed to read temp export metadata: {}", e))?
            .len();
        let dest_url = reqwest::Url::parse(uri)
            .map_err(|e| format!("Failed to parse content URI: {}", e))?;
        let dest_fp = tauri_plugin_fs::FilePath::from(dest_url);
        let opts = tauri_plugin_fs::OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(true)
            .clone();
        let mut file = app.fs().open(dest_fp, opts)
            .map_err(|e| format!("Failed to open content URI for writing: {}", e))?;
        let last_percent = AtomicU64::new(u64::MAX);
        let mut on_progress = |completed: u64, total_bytes: u64| {
            send_export_progress(on_event, &last_percent, "copying", completed, total_bytes);
        };
        copy_stream_with_progress(&mut source, &mut file, total, &mut on_progress)?;
        Ok(())
    })();
    let _ = fs::remove_file(export_path);
    result
}

async fn run_blocking_export<F>(
    on_event: Channel<DownloadEvent>,
    f: F,
) -> Result<u64, AppError>
where
    F: FnOnce(Box<dyn Fn(usize, usize) + Send + Sync>) -> Result<u64, AppError>
        + Send
        + 'static,
{
    let on_event_clone = on_event.clone();
    tokio::task::spawn_blocking(move || {
        let last_percent = AtomicU64::new(u64::MAX);
        let progress_cb: Box<dyn Fn(usize, usize) + Send + Sync> =
            Box::new(move |completed, total| {
                send_export_progress(
                    &on_event_clone,
                    &last_percent,
                    "packing",
                    completed as u64,
                    total as u64,
                );
            });
        f(progress_cb)
    })
    .await
    .map_err(|e| AppError::Other(format!("Export task failed: {}", e)))?
}

async fn run_export<R, F>(
    app: tauri::AppHandle<R>,
    dest_path: &str,
    data_dir: &std::path::Path,
    on_event: Channel<DownloadEvent>,
    f: F,
) -> Result<u64, AppError>
where
    R: tauri::Runtime,
    F: FnOnce(PathBuf, Box<dyn Fn(usize, usize) + Send + Sync>) -> Result<u64, AppError>
        + Send
        + 'static,
{
    let (export_path, content_uri) = resolve_export_path(dest_path, data_dir);
    let _ = on_event.send(DownloadEvent::Started { total: 0 });

    let export_path_for_uri = export_path.clone();

    // Gather all fallible work after Started into one Result so it routes
    // cleanly to either Finished or Error. No ? can escape without reporting.
    let result: Result<u64, AppError> = async {
        let size = run_blocking_export(on_event.clone(), move |progress_cb| {
            f(export_path, progress_cb)
        })
        .await?;

        if let Some(ref uri) = content_uri {
            let app_for_copy = app.clone();
            let path_for_copy = export_path_for_uri.clone();
            let uri_for_copy = uri.clone();
            let events_for_copy = on_event.clone();
            tokio::task::spawn_blocking(move || {
                write_to_content_uri(&app_for_copy, &path_for_copy, &uri_for_copy, &events_for_copy)
            })
            .await
            .map_err(|e| AppError::Other(format!("Export copy task failed: {}", e)))??;
        }

        Ok(size)
    }
    .await;

    match result {
        Ok(size) => {
            let _ = on_event.send(DownloadEvent::Finished {
                downloaded: 0,
                failed: 0,
                total_bytes: size,
                dedup_saved_bytes: 0,
            });
            Ok(size)
        }
        Err(e) => {
            if content_uri.is_some() {
                let _ = fs::remove_file(&export_path_for_uri);
            }
            // Unblock the frontend; the JS "error" handler dismisses the spinner.
            let _ = on_event.send(DownloadEvent::Error { message: e.to_string() });
            Err(e)
        }
    }
}

/// Export one case as a `.aaocase` ZIP file.
///
/// # Arguments
///
/// * `case_id` - ID of the case to export.
/// * `dest_path` - Local path where the ZIP should be saved.
/// * `saves` - Optional current game saves to include.
/// * `include_plugins` - Whether custom plugins go into the ZIP.
/// * `on_event` - Progress channel for the UI.
#[tauri::command]
pub async fn export_case(
    app: tauri::AppHandle,
    paths: State<'_, AppPaths>,
    case_id: u32,
    dest_path: String,
    saves: Option<serde_json::Value>,
    include_plugins: Option<bool>,
    on_event: Channel<DownloadEvent>,
) -> Result<u64, AppError> {
    let data_dir = paths.data_dir.clone();
    let data_dir_for_closure = data_dir.clone();
    let include_plugins_flag = include_plugins.unwrap_or(true);

    let size = run_export(app, &dest_path, &data_dir, on_event, move |export_path, progress_cb| {
        importer::export_aaocase(
            case_id,
            &data_dir_for_closure,
            &export_path,
            Some(&*progress_cb),
            saves.as_ref(),
            include_plugins_flag,
        )
    })
    .await?;

    log::info!("Exported case {} to {} ({} bytes)", case_id, dest_path, size);
    Ok(size)
}

/// Export a sequence of cases as one `.aaocase` ZIP file.
///
/// # Arguments
///
/// * `case_ids` - Case IDs to include.
/// * `sequence_title` - Title for the exported sequence.
/// * `sequence_list` - JSON metadata describing the sequence order.
/// * `dest_path` - Path for the output ZIP.
/// * `saves` - Optional game saves to include.
#[tauri::command]
pub async fn export_sequence(
    app: tauri::AppHandle,
    paths: State<'_, AppPaths>,
    case_ids: Vec<u32>,
    sequence_title: String,
    sequence_list: serde_json::Value,
    dest_path: String,
    saves: Option<serde_json::Value>,
    include_plugins: Option<bool>,
    on_event: Channel<DownloadEvent>,
) -> Result<u64, AppError> {
    let data_dir = paths.data_dir.clone();
    let data_dir_for_closure = data_dir.clone();
    let include_plugins_flag = include_plugins.unwrap_or(true);

    run_export(app, &dest_path, &data_dir, on_event, move |export_path, progress_cb| {
        importer::export_sequence(
            &case_ids,
            &sequence_title,
            &sequence_list,
            &data_dir_for_closure,
            &export_path,
            Some(&*progress_cb),
            saves.as_ref(),
            include_plugins_flag,
        )
    })
    .await
}

/// Export a case collection as one `.aaocase` ZIP file.
#[tauri::command]
pub async fn export_collection(
    app: tauri::AppHandle,
    paths: State<'_, AppPaths>,
    collection_id: String,
    dest_path: String,
    saves: Option<serde_json::Value>,
    include_plugins: Option<bool>,
    on_event: Channel<DownloadEvent>,
) -> Result<u64, AppError> {
    let data_dir = paths.data_dir.clone();
    let data_dir_for_closure = data_dir.clone();

    let coll_data = coll::load_collections(&data_dir);
    let collection = coll_data.collections.iter()
        .find(|c| c.id == collection_id)
        .ok_or_else(|| format!("Collection {} not found", collection_id))?
        .clone();
    let include_plugins_flag = include_plugins.unwrap_or(true);
    let collection_id_for_log = collection.id.clone();

    let size = run_export(app, &dest_path, &data_dir, on_event, move |export_path, progress_cb| {
        importer::export_collection(
            &collection,
            &data_dir_for_closure,
            &export_path,
            Some(&*progress_cb),
            saves.as_ref(),
            include_plugins_flag,
        )
    })
    .await?;

    log::info!("Exported collection {} to {} ({} bytes)", collection_id_for_log, dest_path, size);
    Ok(size)
}

/// Export game saves for one or more cases into a `.aaosave` file.
#[tauri::command]
pub async fn export_save(
    paths: State<'_, AppPaths>,
    case_ids: Vec<u32>,
    saves: serde_json::Value,
    include_plugins: bool,
    dest_path: String,
) -> Result<u64, AppError> {
    let data_dir = paths.data_dir.clone();
    let path = PathBuf::from(&dest_path);
    Ok(tokio::task::spawn_blocking(move || {
        importer::export_aaosave(&case_ids, &saves, include_plugins, &path, &data_dir)
    }).await.map_err(|e| format!("Export task failed: {}", e))??)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    // --- resolve_export_path ---
    // Pure-function regression tests, written before the refactoring.

    #[test]
    fn test_resolve_export_path_normal_path() {
        let tmp = tempfile::tempdir().unwrap();
        let dest = "/some/path/output.aaocase";
        let (path, uri) = resolve_export_path(dest, tmp.path());
        assert_eq!(path, PathBuf::from(dest));
        assert!(uri.is_none(), "normal path must have no content URI");
    }

    #[test]
    fn test_resolve_export_path_content_uri() {
        let tmp = tempfile::tempdir().unwrap();
        let dest =
            "content://com.android.externalstorage.documents/document/primary%3Atest.aaocase";
        let (path, uri) = resolve_export_path(dest, tmp.path());
        assert_eq!(
            path,
            tmp.path().join("_export_temp.aaocase"),
            "content:// URI must route through temp file"
        );
        assert_eq!(uri.as_deref(), Some(dest), "URI string must be preserved verbatim");
    }

    #[test]
    fn test_resolve_export_path_empty_string() {
        let tmp = tempfile::tempdir().unwrap();
        let (path, uri) = resolve_export_path("", tmp.path());
        assert_eq!(path, PathBuf::from(""), "empty path should pass through unchanged");
        assert!(uri.is_none());
    }

    // --- run_blocking_export ---
    // TDD tests written before the commands moved to this helper.
    // Note: tauri::test::mock_app() needs the "test" feature, which won't build
    // in Windows dev setups, so run_export event-sequence tests depend on manual
    // UI testing (Step 8 of the implementation plan).

    #[tokio::test]
    async fn test_run_blocking_export_returns_correct_size() {
        let on_event = tauri::ipc::Channel::new(|_| Ok(()));
        let result = run_blocking_export(on_event, |_cb| Ok(1234u64)).await;
        assert_eq!(result.unwrap(), 1234u64);
    }

    #[tokio::test]
    async fn test_run_blocking_export_calls_progress_callback() {
        let call_count: Arc<Mutex<usize>> = Arc::new(Mutex::new(0));
        let call_count_clone = call_count.clone();

        let sent: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let sent_clone = sent.clone();
        let on_event = tauri::ipc::Channel::new(move |body| {
            if let tauri::ipc::InvokeResponseBody::Json(s) = body {
                sent_clone.lock().unwrap().push(s);
            }
            *call_count_clone.lock().unwrap() += 1;
            Ok(())
        });

        run_blocking_export(on_event, |progress_cb| {
            progress_cb(1, 3);
            progress_cb(2, 3);
            progress_cb(3, 3);
            Ok(0u64)
        })
        .await
        .unwrap();

        assert_eq!(*call_count.lock().unwrap(), 3, "expected exactly 3 progress events");
        for s in sent.lock().unwrap().iter() {
            assert!(
                s.contains("\"export_progress\""),
                "event JSON must be an export progress event: {s}"
            );
            assert!(
                s.contains("\"phase\":\"packing\""),
                "packing phase must be present: {s}"
            );
        }
    }

    #[tokio::test]
    async fn test_run_blocking_export_throttles_dense_progress() {
        let sent: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let sent_clone = sent.clone();
        let on_event = tauri::ipc::Channel::new(move |body| {
            if let tauri::ipc::InvokeResponseBody::Json(s) = body {
                sent_clone.lock().unwrap().push(s);
            }
            Ok(())
        });

        run_blocking_export(on_event, |progress_cb| {
            for completed in 1..=1000 {
                progress_cb(completed, 1000);
            }
            Ok(0u64)
        })
        .await
        .unwrap();

        let events = sent.lock().unwrap();
        assert!(
            events.len() <= 103,
            "dense progress must be throttled, got {} events",
            events.len()
        );
        let last = events.last().expect("at least one progress event");
        assert!(last.contains("\"completed\":1000"), "last event must be final: {last}");
        assert!(last.contains("\"total\":1000"), "last event must carry total: {last}");
        assert!(last.contains("\"export_progress\""), "last event must be export progress: {last}");
    }

    #[test]
    fn test_copy_stream_with_progress_copies_chunks() {
        use std::io::Cursor;

        let data: Vec<u8> = (0..(1024 * 1024)).map(|i| (i % 251) as u8).collect();
        let total = data.len() as u64;
        let mut reader = Cursor::new(data.as_slice());
        let mut writer: Vec<u8> = Vec::new();
        let mut progress: Vec<(u64, u64)> = Vec::new();

        let copied = copy_stream_with_progress(
            &mut reader,
            &mut writer,
            total,
            &mut |done, size| progress.push((done, size)),
        )
        .unwrap();

        assert_eq!(copied, total);
        assert_eq!(writer, data);
        assert_eq!(progress.first().copied(), Some((0, total)));
        assert_eq!(progress.last().copied(), Some((total, total)));
        assert!(progress.len() >= 2, "stream copy must report progress");
        let mut previous = 0;
        for (done, size) in progress {
            assert_eq!(size, total);
            assert!(done >= previous, "progress must be monotonic");
            previous = done;
        }
    }

    #[tokio::test]
    async fn test_run_blocking_export_propagates_error() {
        let on_event = tauri::ipc::Channel::new(|_| Ok(()));
        let result = run_blocking_export(on_event, |_cb| {
            Err(AppError::Other("simulated failure".to_string()))
        })
        .await;
        assert!(result.is_err());
        assert!(
            result.unwrap_err().to_string().contains("simulated failure"),
            "error message must propagate unchanged"
        );
    }

    #[tokio::test]
    async fn test_run_blocking_export_zero_progress_ok() {
        // A closure that never calls the progress callback must still succeed.
        let on_event = tauri::ipc::Channel::new(|_| Ok(()));
        let result = run_blocking_export(on_event, |_cb| Ok(0u64)).await;
        assert_eq!(result.unwrap(), 0u64);
    }
}
