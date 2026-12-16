//! Parallel downloading of case assets.
//!
//! This module runs the HTTP downloads themselves: retry handling, progress
//! updates sent over channels, and filename generation.

mod download;
mod log;
mod url_encoding;
mod utils;
pub use download::download_assets;
// Re-exported for test submodules via `use super::*`
#[cfg(test)]
use download::{body_too_large, download_single_asset, download_with_retry, PER_ASSET_TIMEOUT};
#[cfg(test)]
use log::DownloadLog;
#[cfg(test)]
use url_encoding::encode_url;
#[cfg(test)]
use utils::{check_skip_existing, generate_filename, should_hash_skipped};
#[cfg(test)]
use utils::SKIP_HASH_LIMIT;

use serde::Serialize;

use super::manifest::FailedAsset;

/// A download progress update sent to the frontend.
#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data")]
pub enum DownloadEvent {
    #[serde(rename = "started")]
    Started { total: usize },
    #[serde(rename = "progress")]
    Progress {
        completed: usize,
        total: usize,
        current_url: String,
        bytes_downloaded: u64,
        elapsed_ms: u64,
    },
    #[serde(rename = "export_progress")]
    ExportProgress {
        phase: String,
        completed: u64,
        total: u64,
    },
    #[serde(rename = "finished")]
    Finished {
        downloaded: usize,
        failed: usize,
        total_bytes: u64,
        #[serde(default)]
        dedup_saved_bytes: u64,
    },
    #[serde(rename = "error")]
    #[allow(dead_code)] // Part of the JS API contract: download.js handles "error" events
    Error { message: String },
    #[serde(rename = "sequence_progress")]
    SequenceProgress {
        current_part: usize,
        total_parts: usize,
        part_title: String,
    },
}

/// Metadata for an asset that downloaded successfully.
#[derive(Debug, Clone)]
pub struct DownloadedAsset {
    pub original_url: String,
    pub local_path: String,
    pub size: u64,
    /// xxh3_64 hash of the file content, computed at download time from the bytes in memory.
    pub content_hash: u64,
}

/// Outcome of a batch download.
pub struct DownloadResult {
    pub downloaded: Vec<DownloadedAsset>,
    pub failed: Vec<FailedAsset>,
}

#[cfg(test)]
mod test_url_encoding;
#[cfg(test)]
mod test_utils;
#[cfg(test)]
mod test_download;
