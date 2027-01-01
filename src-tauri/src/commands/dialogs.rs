//! Commands that open native system dialogs for picking files and folders.
//!
//! Wraps `tauri-plugin-dialog` so file and folder picking behaves the same
//! across platforms.

use crate::error::AppError;

/// Open a native folder picker.
///
/// # Returns
///
/// The chosen directory as a string, or `None` when the user cancels.
///
/// # Errors
///
/// Returns an error on Android because folder picking through the SAF is
/// not implemented for this command.
#[tauri::command]
pub async fn pick_folder(_app: tauri::AppHandle) -> Result<Option<String>, AppError> {
    #[cfg(not(target_os = "android"))]
    {
        use tauri_plugin_dialog::DialogExt;
        let result = _app
            .dialog()
            .file()
            .set_title("Select aaoffline download folder")
            .blocking_pick_folder();
        match result {
            Some(file_path) => {
                let path = file_path
                    .into_path()
                    .map_err(|e| format!("Invalid path: {}", e))?;
                Ok(Some(path.to_string_lossy().to_string()))
            }
            None => Ok(None),
        }
    }
    #[cfg(target_os = "android")]
    {
        Err("Folder picking is not supported on Android. Use file import instead.".to_string().into())
    }
}

/// Open a native file picker for AAO files.
///
/// Filters on `.aaocase`, `.aaoplug`, `.aaosave`, and `.zip` files.
///
/// # Returns
///
/// The chosen file path as a string, or a content URI on Android.
#[tauri::command]
pub async fn pick_import_file(app: tauri::AppHandle) -> Result<Option<String>, AppError> {
    use tauri_plugin_dialog::DialogExt;
    let mut builder = app
        .dialog()
        .file()
        .set_title("Select .aaocase, .aaoplug, or .aaosave file");

    // Android's SAF filters by MIME type rather than file extension.
    if cfg!(target_os = "android") {
        builder = builder.add_filter("AAO Files", &["application/zip", "application/octet-stream"]);
    } else {
        builder = builder.add_filter("AAO Files", &["aaocase", "aaoplug", "aaosave", "zip"]);
    }

    let result = builder.blocking_pick_file();
    match result {
        Some(file_path) => {
            // Desktop: into_path() yields a filesystem path.
            // Android: into_path() fails for content:// URIs.
            // Try the path conversion first, then fall back to URI handling.
            if let Some(path) = file_path.as_path() {
                Ok(Some(path.to_string_lossy().to_string()))
            } else {
                // Android content:// URI: turn it into a string for import_case,
                // which copies it to a temp file through Tauri's fs plugin.
                Ok(Some(file_path.to_string()))
            }
        }
        None => Ok(None),
    }
}

/// Shared helper for "Save As" dialogs on Android (no extension filters) and desktop.
fn pick_save_file(app: &tauri::AppHandle, title: &str, filter_name: &str, ext: &str, default_name: &str) -> Result<Option<String>, AppError> {
    use tauri_plugin_dialog::DialogExt;
    let mut builder = app.dialog().file()
        .set_title(title)
        .set_file_name(default_name);
    if !cfg!(target_os = "android") {
        builder = builder.add_filter(filter_name, &[ext]);
    }
    match builder.blocking_save_file() {
        Some(file_path) => {
            if let Some(path) = file_path.as_path() {
                Ok(Some(path.to_string_lossy().to_string()))
            } else {
                Ok(Some(file_path.to_string()))
            }
        }
        None => Ok(None),
    }
}

#[tauri::command]
pub async fn pick_export_file(app: tauri::AppHandle, default_name: String) -> Result<Option<String>, AppError> {
    pick_save_file(&app, "Export case as .aaocase", "AAO Case", "aaocase", &default_name)
}

#[tauri::command]
pub async fn pick_export_plugin_file(app: tauri::AppHandle, default_name: String) -> Result<Option<String>, AppError> {
    pick_save_file(&app, "Export plugins as .aaoplug", "AAO Plugin", "aaoplug", &default_name)
}

#[tauri::command]
pub async fn pick_export_save_file(app: tauri::AppHandle, default_name: String) -> Result<Option<String>, AppError> {
    pick_save_file(&app, "Export saves as .aaosave", "AAO Save", "aaosave", &default_name)
}

/// Pick a folder holding a library from another copy of the app.
///
/// Returns `None` if the user cancels. Not offered on Android.
#[tauri::command]
pub async fn pick_library_folder(_app: tauri::AppHandle) -> Result<Option<String>, AppError> {
    #[cfg(not(target_os = "android"))]
    {
        use tauri_plugin_dialog::DialogExt;
        let picked = _app
            .dialog()
            .file()
            .set_title("Select the folder of another AAO Offline Player library")
            .blocking_pick_folder();
        match picked {
            Some(folder) => {
                let path = folder.into_path().map_err(|e| format!("Invalid path: {}", e))?;
                Ok(Some(path.to_string_lossy().into_owned()))
            }
            None => Ok(None),
        }
    }
    #[cfg(target_os = "android")]
    {
        Ok(None)
    }
}
