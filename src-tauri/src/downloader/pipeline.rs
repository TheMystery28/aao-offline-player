//! The high-level download pipeline for cases and sequences.
//!
//! This module runs the steps of downloading a case in order:
//! 1. Fetch the case metadata from AAO.
//! 2. Save the metadata files locally.
//! 3. Extract and classify every required asset.
//! 4. Download the assets in parallel (with de-duplication).
//! 5. Rewrite asset URLs in the case data to point at local files.
//! 6. Build and save the case manifest.

use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use tauri::ipc::Channel;

use crate::error::AppError;

use super::{AssetRef, SitePaths, AAONLINE_BASE};
use super::asset_downloader::DownloadEvent;
use super::manifest::CaseManifest;

/// Assets that have been extracted, deduplicated, classified, and filtered, ready to download.
pub struct PreparedAssets {
    pub to_download: Vec<AssetRef>,
    pub cached_defaults: Vec<(String, String)>, // (url, local_path) pairs
    pub case_specific_count: usize,
    pub shared_count: usize,
}

/// Extract every asset from the trial data, default sprites and places
/// included, with duplicates removed. Returns the raw list before
/// classification, shared by all download commands.
pub fn extract_all_assets(
    trial_data: &serde_json::Value,
    site_paths: &SitePaths,
    engine_dir: &Path,
) -> Vec<AssetRef> {
    let default_data = super::default_data::DefaultData::for_engine(engine_dir);
    let mut assets =
        super::asset_resolver::extract_asset_urls(trial_data, site_paths, &default_data);

    let default_sprites = super::asset_resolver::extract_default_sprite_assets(
        trial_data, site_paths, &default_data,
    );
    let default_places =
        super::asset_resolver::extract_default_place_assets(&default_data, site_paths);

    let existing_urls: HashSet<String> = assets.iter().map(|a| a.url.clone()).collect();
    for sprite in default_sprites {
        if existing_urls.contains(&sprite.url) {
            if !sprite.local_path.is_empty() {
                if let Some(existing) = assets.iter_mut().find(|a| a.url == sprite.url && a.local_path.is_empty()) {
                    existing.local_path = sprite.local_path.clone();
                    existing.is_default = true;
                }
            }
        } else {
            assets.push(sprite);
        }
    }
    for place in default_places {
        if !existing_urls.contains(&place.url) {
            assets.push(place);
        }
    }

    assets
}

/// Extract, deduplicate, and classify all assets a case needs.
///
/// Finds every image, audio file, and script asset the case uses, sorts them
/// into case-specific or shared/defaults, and checks which ones are already
/// in the local cache.
pub fn extract_and_prepare_assets(
    trial_data: &serde_json::Value,
    site_paths: &SitePaths,
    engine_dir: &Path,
    data_dir: &Path,
) -> PreparedAssets {
    let assets = extract_all_assets(trial_data, site_paths, engine_dir);
    let (case_specific, shared) = super::asset_resolver::classify_assets(assets);
    let case_specific_count = case_specific.len();
    let shared_count = shared.len();

    let mut missing_defaults: Vec<AssetRef> = Vec::new();
    let mut cached_defaults: Vec<(String, String)> = Vec::new();
    for a in shared {
        if a.local_path.is_empty() {
            missing_defaults.push(a);
            continue;
        }
        if super::vfs::asset_exists(data_dir, &a.local_path) {
            cached_defaults.push((a.url.clone(), a.local_path.clone()));
        } else {
            missing_defaults.push(a);
        }
    }

    let mut to_download = case_specific;
    to_download.extend(missing_defaults);

    PreparedAssets {
        to_download,
        cached_defaults,
        case_specific_count,
        shared_count,
    }
}

/// Save trial_info.json into a case directory.
/// Writes the site's raw JSON string verbatim (it's already valid JSON, so
/// no reparse and no pretty-print).
pub fn save_trial_info(case_dir: &Path, info_json: &str) -> Result<(), AppError> {
    fs::write(case_dir.join("trial_info.json"), info_json)
        .map_err(|e| format!("Failed to write trial_info.json: {}", e))?;
    Ok(())
}

/// Write trial_data.json as compact JSON from an already parsed Value.
pub fn write_trial_data(case_dir: &Path, trial_data: &serde_json::Value) -> Result<(), AppError> {
    let json = serde_json::to_string(trial_data)
        .map_err(|e| format!("Failed to serialize trial_data: {}", e))?;
    fs::write(case_dir.join("trial_data.json"), json)
        .map_err(|e| format!("Failed to write trial_data.json: {}", e))?;
    Ok(())
}

/// Run the full download pipeline for one case.
///
/// This is the main function for downloading a case from scratch. It handles
/// fetching, downloading, de-duplication, and building the final manifest.
///
/// # Arguments
///
/// * `case_id` - AAO case ID to download.
/// * `client` - The shared HTTP client.
/// * `site_paths` - Site config, including the asset directory layout.
/// * `on_event` - Channel that streams progress updates to the UI.
/// * `concurrency` - How many asset downloads may run at once.
/// * `cancellation` - Generation-counter handle; each asset checks `snapshot`.
/// * `snapshot` - Generation captured when the operation started; a mismatch means cancelled.
///
/// # Returns
///
/// The `CaseManifest` for the case that finished downloading.
pub(crate) async fn download_single_case(
    case_id: u32,
    client: &reqwest::Client,
    site_paths: &SitePaths,
    engine_dir: &Path,
    data_dir: &Path,
    dedup_index: Option<&super::dedup::DedupIndex>,
    on_event: &Channel<DownloadEvent>,
    concurrency: usize,
    cancellation: &super::cancel::Cancellation,
    snapshot: u64,
) -> Result<CaseManifest, AppError> {
    // 1. Fetch case data (may reuse the payload from the frontend pre-check)
    let fetched = super::fetch_cache::fetch_case_cached(client, case_id).await?;
    let case_info = fetched.case_info;
    let trial_data = fetched.trial_data;
    let info_json = fetched.info_json;

    // 2. Write trial_info.json
    let case_dir = data_dir.join("case").join(case_id.to_string());
    fs::create_dir_all(&case_dir)
        .map_err(|e| format!("Failed to create case directory: {}", e))?;
    save_trial_info(&case_dir, &info_json)?;

    // 3. Extract and prepare the assets
    let prepared = extract_and_prepare_assets(&trial_data, site_paths, engine_dir, data_dir);
    let mut to_download = prepared.to_download;

    // 4. Check whether aaonline is reachable
    let aaonline_up = super::case_fetcher::is_aaonline_reachable(client).await;
    if !aaonline_up {
        to_download.retain(|a| !a.url.starts_with(AAONLINE_BASE));
    }

    // 5. Download the assets
    let case_dir_buf = PathBuf::from(&case_dir);
    let data_dir_buf = PathBuf::from(data_dir);
    let result = super::asset_downloader::download_assets(
        client,
        to_download,
        &case_dir_buf,
        &data_dir_buf,
        dedup_index,
        on_event,
        concurrency,
        cancellation,
        snapshot,
    )
    .await?;

    // 6. Rewrite external URLs in trial_data (already parsed) and save it compact
    let mut data_value = trial_data;
    super::asset_resolver::rewrite_external_urls(&mut data_value, case_id, &result.downloaded);
    write_trial_data(&case_dir, &data_value)?;

    // 7. Build and save the manifest
    let mut manifest = super::manifest::build_manifest(
        &case_info,
        &result.downloaded,
        result.failed,
        prepared.case_specific_count,
        prepared.shared_count,
    );
    for (url, local_path) in &prepared.cached_defaults {
        manifest.asset_map.insert(url.clone(), local_path.clone());
    }
    manifest.assets.total_downloaded = manifest.asset_map.len();
    super::manifest::write_manifest(&manifest, &case_dir)?;

    // 8. Register the downloaded assets in the dedup index
    if let Some(ref index) = dedup_index {
        for asset in &result.downloaded {
            if !asset.local_path.is_empty() && asset.content_hash != 0 {
                let reg_path = if asset.local_path.starts_with("defaults/") {
                    asset.local_path.clone()
                } else {
                    super::asset_paths::case_relative(case_id, &asset.local_path)
                };
                let _ = index.register(&reg_path, asset.size, asset.content_hash);
            }
        }
    }

    // 9. Post-download finalization, only when inline dedup wasn't available
    if dedup_index.is_none() {
        let _ = on_event.send(DownloadEvent::Progress {
            completed: 0,
            total: 1,
            current_url: "Optimizing storage...".to_string(),
            bytes_downloaded: 0,
            elapsed_ms: 0,
        });
        let (dedup_count, _) = super::dedup::finalize_case_import(case_id, data_dir, dedup_index);
        if dedup_count > 0 {
            return super::manifest::read_manifest(&case_dir);
        }
    }

    Ok(manifest)
}


#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_save_trial_info_writes_raw_json_verbatim() {
        let dir = tempfile::tempdir().unwrap();
        let raw = r#"{"id":42,"title":"Raw Title"}"#;
        save_trial_info(dir.path(), raw).unwrap();
        let written = std::fs::read_to_string(dir.path().join("trial_info.json")).unwrap();
        assert_eq!(written, raw, "raw JSON must be written verbatim (no pretty-print)");
    }

    #[test]
    fn test_write_trial_data_is_compact() {
        let dir = tempfile::tempdir().unwrap();
        let value = serde_json::json!({"profiles": [0, {"base": "Phoenix"}], "frames": [0]});
        let compact = serde_json::to_string(&value).unwrap();
        super::write_trial_data(dir.path(), &value).unwrap();
        let written = std::fs::read_to_string(dir.path().join("trial_data.json")).unwrap();
        assert_eq!(written, compact, "trial_data.json must be compact JSON");
        assert!(!written.contains('\n'), "no pretty-print newlines");
    }
}
