use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use futures::stream::{self, StreamExt};
use reqwest::Client;
use tauri::ipc::Channel;
use tokio::io::AsyncWriteExt;

use crate::error::AppError;
use super::log::DownloadLog;
use super::url_encoding::encode_url;
use super::utils::{check_skip_existing, generate_filename, should_hash_skipped};
use super::{DownloadEvent, DownloadResult, DownloadedAsset};
use crate::downloader::cancel::Cancellation;
use crate::downloader::dedup::{DedupIndex, check_and_promote};
use crate::downloader::manifest::FailedAsset;
use crate::downloader::AssetRef;

const DEFAULT_CONCURRENCY: usize = 3;
const MAX_RETRIES: u32 = 3;
const BASE_RETRY_DELAY: Duration = Duration::from_secs(2);
pub(super) const PER_ASSET_TIMEOUT: Duration = Duration::from_secs(15);
/// Timeout for downloading the full response body of the main request. It's
/// deliberately generous: reqwest's `.timeout()` covers the ENTIRE body, and
/// 15s cut off legitimate slow downloads (a regression seen in the first
/// execution). Probes still use the short 15s timeout.
pub(super) const DOWNLOAD_BODY_TIMEOUT: Duration = Duration::from_secs(60);

/// Download assets with progress updates and retries.
/// - An asset with `local_path` set is saved to `engine_dir/{local_path}` (internal AAO assets).
/// - An asset with an empty `local_path` is saved to `case_dir/assets/{hash}` (external assets).
pub async fn download_assets(
    client: &Client,
    assets: Vec<AssetRef>,
    case_dir: &PathBuf,
    engine_dir: &PathBuf,
    dedup_index: Option<&DedupIndex>,
    on_event: &Channel<DownloadEvent>,
    concurrency: usize,
    cancellation: &Cancellation,
    snapshot: u64,
) -> Result<DownloadResult, AppError> {
    let total = assets.len();
    let concurrency = if concurrency == 0 { DEFAULT_CONCURRENCY } else { concurrency };
    let case_assets_dir = case_dir.join("assets");
    std::fs::create_dir_all(&case_assets_dir)
        .map_err(|e| format!("Failed to create assets directory: {}", e))?;

    let log = Arc::new(DownloadLog::new(&case_dir.join("download_log.txt"))?);
    log.log(&format!(
        "=== Download started: {} assets, concurrency={}, max_retries={} ===",
        total, concurrency, MAX_RETRIES
    ));

    for (i, asset) in assets.iter().enumerate() {
        let save_to = if asset.local_path.is_empty() {
            format!("case/assets/{}", generate_filename(&asset.url))
        } else {
            asset.local_path.clone()
        };
        log.log(&format!(
            "  QUEUED [{}] type={} save={} url={}",
            i, asset.asset_type, save_to, asset.url
        ));
    }

    on_event.send(DownloadEvent::Started { total }).ok();

    let completed = Arc::new(AtomicUsize::new(0));
    let total_bytes = Arc::new(AtomicU64::new(0));
    let failed = Arc::new(AtomicUsize::new(0));
    let start_time = std::time::Instant::now();

    let results: Vec<Result<DownloadedAsset, FailedAsset>> = stream::iter(assets.into_iter())
        .map(|asset| {
            let client = client.clone();
            let case_base = case_dir.clone();
            let engine = engine_dir.clone();
            let completed = completed.clone();
            let total_bytes = total_bytes.clone();
            let failed = failed.clone();
            let on_event = on_event.clone();
            let log = log.clone();
            let cancellation = cancellation.clone();
            // Move the owned AssetRef fields straight out; avoids 3 String clones per asset
            let url = asset.url;
            let asset_type = asset.asset_type;
            let local_path = asset.local_path;

            async move {
                // Check for cancellation before each asset
                if cancellation.is_cancelled(snapshot) {
                    let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
                    on_event.send(DownloadEvent::Progress {
                        completed: done, total, current_url: url.clone(),
                        bytes_downloaded: total_bytes.load(Ordering::Relaxed),
                        elapsed_ms: start_time.elapsed().as_millis() as u64,
                    }).ok();
                    return Err(FailedAsset {
                        url, asset_type, local_path: String::new(),
                        error: "Cancelled".to_string(),
                    });
                }

                // Choose where the file goes
                let (save_dir, relative_path) = if local_path.is_empty() {
                    // External asset: case_dir/assets/{hash} (save_dir=case_dir, rel=assets/{hash})
                    let filename = generate_filename(&url);
                    (case_base.clone(), format!("assets/{}", filename))
                } else {
                    // Internal asset: engine/{local_path}
                    (engine.clone(), local_path.clone())
                };

                // Skip when the file's already local (keeps defaults from downloading twice)
                if let Some(size) = check_skip_existing(&save_dir, &relative_path) {
                    log.log(&format!(
                        "  SKIP_EXISTS size={} file={} url={}",
                        size, relative_path, url
                    ));
                    let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
                    on_event
                        .send(DownloadEvent::Progress {
                            completed: done,
                            total,
                            current_url: url.clone(),
                            bytes_downloaded: total_bytes.load(Ordering::Relaxed),
                            elapsed_ms: start_time.elapsed().as_millis() as u64,
                        })
                        .ok();
                    // Only cheap files get hashed (VFS pointers are tiny; large cached
                    // tracks are filled in later by scan_and_register).
                    let content_hash = if should_hash_skipped(size) {
                        let file_path = save_dir.join(&relative_path);
                        let hash_path =
                            crate::downloader::vfs::resolve_path(&file_path, &save_dir, &save_dir);
                        std::fs::read(&hash_path)
                            .map(|bytes| xxhash_rust::xxh3::xxh3_64(&bytes))
                            .unwrap_or(0)
                    } else {
                        0
                    };
                    return Ok(DownloadedAsset {
                        original_url: url,
                        local_path: relative_path,
                        size,
                        content_hash,
                    });
                }

                match download_with_retry(&client, &url, &save_dir, &relative_path, &log, &asset_type).await {
                    Ok(mut result) => {
                        // Post-download dedup: check whether identical content already exists
                        // (skipped with content_hash == 0: nothing to dedup or register)
                        if let Some(idx) = dedup_index {
                            if result.content_hash != 0 {
                            if let Some(existing) = check_and_promote(
                                &engine, result.content_hash, idx, None,
                            ) {
                                if existing != result.local_path {
                                    // When the freshly saved file is a canonical default
                                    // (defaults/sounds/, defaults/images/, and so on) and the
                                    // existing match lives in defaults/shared/, keep the
                                    // canonical copy: the engine looks it up by fixed path.
                                    // Instead, delete the shared copy.
                                    let saved_is_canonical = result.local_path.starts_with("defaults/")
                                        && !result.local_path.starts_with("defaults/shared/");
                                    let existing_is_shared = existing.starts_with("defaults/shared/");

                                    if saved_is_canonical && existing_is_shared {
                                        // Keep the canonical file and replace the shared one with a VFS pointer.
                                        // The shared copy can't just be deleted: other cases may point at it with VFS pointers.
                                        let shared_file = save_dir.join(&existing);
                                        let _ = std::fs::remove_file(&shared_file);
                                        let _ = crate::downloader::vfs::write_vfs_pointer(&shared_file, &result.local_path);
                                        let _ = idx.register(
                                            &result.local_path, result.size, result.content_hash,
                                        );
                                        log.log(&format!(
                                            "  DEDUP_KEEP_CANONICAL hash={:016x} keep={} shared_alias={}",
                                            result.content_hash, result.local_path, existing
                                        ));
                                    } else {
                                        // Write a VFS pointer instead of deleting, leaving one physical copy
                                        let saved = save_dir.join(&result.local_path);
                                        let _ = std::fs::remove_file(&saved);
                                        let _ = crate::downloader::vfs::write_vfs_pointer(&saved, &existing);
                                        log.log(&format!(
                                            "  DEDUP_VFS_ALIAS hash={:016x} pointer={} -> target={}",
                                            result.content_hash, result.local_path, existing
                                        ));
                                        result.local_path = existing;
                                    }
                                }
                            } else {
                                // No match: register the new file in the index
                                let _ = idx.register(
                                    &result.local_path, result.size, result.content_hash,
                                );
                            }
                            }
                        }

                        total_bytes.fetch_add(result.size, Ordering::Relaxed);
                        let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
                        on_event
                            .send(DownloadEvent::Progress {
                                completed: done,
                                total,
                                current_url: url.clone(),
                                bytes_downloaded: total_bytes.load(Ordering::Relaxed),
                                elapsed_ms: start_time.elapsed().as_millis() as u64,
                            })
                            .ok();
                        Ok(result)
                    }
                    Err(e) => {
                        let err_msg = e.to_string();
                        failed.fetch_add(1, Ordering::Relaxed);
                        let done = completed.fetch_add(1, Ordering::Relaxed) + 1;
                        log.log(&format!(
                            "  FINAL_FAIL type={} url={} err={}",
                            asset_type, url, err_msg
                        ));
                        on_event
                            .send(DownloadEvent::Progress {
                                completed: done,
                                total,
                                current_url: url.clone(),
                                bytes_downloaded: total_bytes.load(Ordering::Relaxed),
                                elapsed_ms: start_time.elapsed().as_millis() as u64,
                            })
                            .ok();
                        Err(FailedAsset {
                            url,
                            asset_type,
                            local_path: relative_path,
                            error: err_msg,
                        })
                    }
                }
            }
        })
        .buffer_unordered(concurrency)
        .collect()
        .await;

    let mut downloaded: Vec<DownloadedAsset> = Vec::new();
    let mut failed_assets: Vec<FailedAsset> = Vec::new();
    for result in results {
        match result {
            Ok(asset) => downloaded.push(asset),
            Err(fail) => failed_assets.push(fail),
        }
    }
    let fail_count = failed.load(Ordering::Relaxed);
    let bytes = total_bytes.load(Ordering::Relaxed);

    log.log(&format!(
        "=== Download finished: {} OK, {} FAILED, {} bytes total ===",
        downloaded.len(),
        fail_count,
        bytes
    ));

    on_event
        .send(DownloadEvent::Finished {
            downloaded: downloaded.len(),
            failed: fail_count,
            total_bytes: bytes,
            dedup_saved_bytes: 0,
        })
        .ok();

    Ok(DownloadResult {
        downloaded,
        failed: failed_assets,
    })
}

pub(crate) async fn download_with_retry(
    client: &Client,
    url: &str,
    base_dir: &PathBuf,
    relative_path: &str,
    log: &DownloadLog,
    asset_type: &str,
) -> Result<DownloadedAsset, AppError> {
    let mut last_err = String::new();

    for attempt in 0..MAX_RETRIES {
        log.log(&format!(
            "  ATTEMPT {}/{} type={} url={}",
            attempt + 1, MAX_RETRIES, asset_type, url
        ));

        match download_single_asset(client, url, base_dir, relative_path, log, asset_type).await {
            Ok(result) => {
                log.log(&format!(
                    "  OK size={} file={} url={}",
                    result.size, result.local_path, url
                ));
                return Ok(result);
            }
            Err(e) => {
                last_err = e.to_string();
                log.log(&format!(
                    "  ERR attempt={} err={} url={}",
                    attempt + 1, last_err, url
                ));

                let is_retryable = last_err.contains("429")
                    || last_err.contains("503")
                    || last_err.contains("502")
                    || last_err.contains("timeout")
                    || last_err.contains("connection")
                    || last_err.contains("reset")
                    || last_err.contains("closed");

                if !is_retryable && attempt == 0 {
                    return Err(last_err.into());
                }

                if attempt < MAX_RETRIES - 1 {
                    let delay = BASE_RETRY_DELAY * 2u32.pow(attempt);
                    log.log(&format!("  WAIT {:?} before retry", delay));
                    tokio::time::sleep(delay).await;
                }
            }
        }
    }

    Err(last_err.into())
}

pub(crate) async fn download_single_asset(
    client: &Client,
    url: &str,
    base_dir: &PathBuf,
    relative_path: &str,
    log: &DownloadLog,
    asset_type: &str,
) -> Result<DownloadedAsset, AppError> {
    let encoded_url = encode_url(url);
    if encoded_url != url {
        log.log(&format!("  URL_ENCODED: {} → {}", url, encoded_url));
    }

    let response = do_request(client, &encoded_url, url, log).await?;

    let status = response.status();
    let status_code = status.as_u16();
    let content_type = response
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("(none)")
        .to_string();
    let content_length = response
        .headers()
        .get("content-length")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("(none)")
        .to_string();
    let location = response
        .headers()
        .get("location")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("(none)")
        .to_string();
    let final_url = response.url().to_string();
    log.log(&format!(
        "  HTTP {} content-type={} content-length={} final_url={} location={} url={}",
        status_code, content_type, content_length, final_url, location, url
    ));

    if !status.is_success() {
        if status.is_redirection() {
            return Err(AppError::Other(format!(
                "HTTP {} redirect to: {} (reqwest did not follow)", status_code, location
            )));
        }
        return Err(AppError::HttpStatus { status: status_code, url: url.to_string() });
    }

    // Validate content type: reject HTML error pages in place of media assets
    if content_type.contains("text/html") {
        let media_types = ["sprite", "background", "evidence", "music", "sound", "voice", "popup", "lock", "icon", "place"];
        if media_types.iter().any(|t| asset_type.contains(t)) {
            log.log(&format!("  CONTENT_TYPE_MISMATCH: expected media, got text/html for {}", url));
            return Err(format!("Received HTML instead of {} asset (likely a CDN error page)", asset_type).into());
        }
    }

    // Save content-length so the stream can be checked against it
    let expected_len = response.content_length();
    let file_path = base_dir.join(relative_path);
    let part_path = PathBuf::from(format!("{}.part", file_path.to_string_lossy()));

    if let Some(parent) = file_path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| {
                log.log(&format!("  MKDIR_ERR {} err={}", parent.display(), e));
                format!("Failed to create directory: {}", e)
            })?;
    }

    // Stream into a .part file, hashing as chunks arrive, then rename atomically.
    let mut file = tokio::fs::File::create(&part_path)
        .await
        .map_err(|e| {
            log.log(&format!("  CREATE_ERR {} err={}", part_path.display(), e));
            format!("Failed to create file: {}", e)
        })?;
    let mut hasher = xxhash_rust::xxh3::Xxh3::new();
    let mut stream = response.bytes_stream();
    let mut written: u64 = 0;

    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| {
            let _ = std::fs::remove_file(&part_path);
            log.log(&format!("  STREAM_ERR err={}", e));
            format!("Failed to read body: {}", e)
        })?;
        hasher.update(&chunk);
        file.write_all(&chunk).await.map_err(|e| {
            let _ = std::fs::remove_file(&part_path);
            log.log(&format!("  WRITE_ERR err={}", e));
            format!("Failed to write file: {}", e)
        })?;
        written += chunk.len() as u64;
        if body_too_large(expected_len, written) {
            let _ = std::fs::remove_file(&part_path);
            log.log(&format!(
                "  OVERSIZED: expected {} bytes, got >{} for {}",
                expected_len.unwrap_or(0), written, url
            ));
            return Err(format!(
                "Download exceeded Content-Length: expected {} bytes, got more",
                expected_len.unwrap_or(0)
            ).into());
        }
    }

    file.flush().await.map_err(|e| {
        let _ = std::fs::remove_file(&part_path);
        log.log(&format!("  FLUSH_ERR err={}", e));
        format!("Failed to flush file: {}", e)
    })?;
    drop(file);

    if written == 0 {
        let _ = std::fs::remove_file(&part_path);
        log.log(&format!("  EMPTY response body for {}", url));
        return Err("Empty response body".to_string().into());
    }

    if let Some(expected) = expected_len {
        if written != expected {
            let _ = std::fs::remove_file(&part_path);
            log.log(&format!(
                "  TRUNCATED: expected {} bytes, got {} for {}",
                expected, written, url
            ));
            return Err(format!("Truncated download: expected {} bytes, got {}", expected, written).into());
        }
    }

    let content_hash = hasher.digest();

    // Reject imgur's "removed" placeholder: 503 bytes, served with HTTP 200 for dead image URLs.
    const IMGUR_REMOVED_HASH: u64 = 0x38da9bd2e10a4bc8;
    if content_hash == IMGUR_REMOVED_HASH {
        let _ = std::fs::remove_file(&part_path);
        log.log(&format!("  IMGUR_REMOVED detected for {}", url));
        return Err("Image has been removed from imgur".to_string().into());
    }

    tokio::fs::rename(&part_path, &file_path)
        .await
        .map_err(|e| {
            let _ = std::fs::remove_file(&part_path);
            log.log(&format!("  RENAME_ERR {} err={}", file_path.display(), e));
            format!("Failed to finalize file: {}", e)
        })?;

    let verify_exists = file_path.exists();
    let verify_size = if verify_exists {
        std::fs::metadata(&file_path).map(|m| m.len()).unwrap_or(0)
    } else {
        0
    };
    log.log(&format!(
        "  VERIFIED exists={} size_on_disk={} path={}",
        verify_exists, verify_size, file_path.display()
    ));

    Ok(DownloadedAsset {
        original_url: url.to_string(),
        local_path: relative_path.to_string(),
        size: written,
        content_hash,
    })
}

/// True once the streamed byte count exceeds the declared
/// Content-Length (a guard against oversized or adversarial bodies).
pub(super) fn body_too_large(expected: Option<u64>, written: u64) -> bool {
    expected.is_some_and(|e| written > e)
}

/// Send an HTTP GET request with protocol-aware handling:
/// - For external http:// URLs, try HTTPS first (many sites dropped HTTP/port 80)
///   and fall back to HTTP only when HTTPS fails.
/// - Retries with HTTPS when a redirect fails (malformed Location header).
/// - Follows 3xx redirects manually when the Location header has unencoded spaces.
pub(crate) async fn do_request(
    client: &Client,
    request_url: &str,
    original_url: &str,
    log: &DownloadLog,
) -> Result<reqwest::Response, AppError> {
    // For external http:// URLs, try HTTPS first to skip the 30s timeout on dead port 80.
    // AAO URLs are already https://, so only third-party hosts hit this path.
    if request_url.starts_with("http://") {
        let https_url = encode_url(&request_url.replacen("http://", "https://", 1));
        log.log(&format!(
            "  HTTPS_FIRST: trying https before http: {} → {}",
            request_url, https_url
        ));

        match client
            .get(&https_url)
            .header("User-Agent", "AAO-Offline-Player/0.1")
            .timeout(PER_ASSET_TIMEOUT)
            .send()
            .await
        {
            Ok(resp) if resp.status().is_success() => {
                log.log(&format!("  HTTPS_FIRST: success ({})", resp.status()));
                return Ok(resp);
            }
            Ok(resp) if resp.status().is_redirection() => {
                // HTTPS answered with a redirect; try to follow it manually
                if let Some(location) = resp.headers().get("location") {
                    let loc_str = location.to_str().unwrap_or("").to_string();
                    if !loc_str.is_empty() {
                        let encoded_loc = encode_url(&loc_str);
                        log.log(&format!(
                            "  MANUAL_REDIRECT (from HTTPS): {} → {}",
                            https_url, encoded_loc
                        ));
                        return Ok(client
                            .get(&encoded_loc)
                            .header("User-Agent", "AAO-Offline-Player/0.1")
                            .send()
                            .await
                            .map_err(|e| AppError::Other(format!("Failed to follow redirect to {}: {}", encoded_loc, e)))?);
                    }
                }
                // Redirect without a Location header: return as-is so the caller handles the error
                return Ok(resp);
            }
            Ok(resp) => {
                log.log(&format!(
                    "  HTTPS_FIRST: got {} — falling back to original http",
                    resp.status()
                ));
                // Fall through and try the original HTTP URL
            }
            Err(e) => {
                log.log(&format!(
                    "  HTTPS_FIRST: failed ({}) — falling back to original http",
                    e
                ));
                // Fall through and try the original HTTP URL
            }
        }
    }

    // Standard request, or the HTTP fallback after HTTPS failed
    let response = client
        .get(request_url)
        .header("User-Agent", "AAO-Offline-Player/0.1")
        .timeout(DOWNLOAD_BODY_TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            if e.is_timeout() {
                AppError::Timeout(e.to_string())
            } else if e.is_connect() {
                AppError::Network(e.to_string())
            } else if e.is_request() {
                AppError::Other(format!("request error: {}", e))
            } else if e.is_redirect() {
                AppError::Other(format!("redirect error: {}", e))
            } else {
                AppError::Other(format!("HTTP error: {}", e))
            }
        })?;

    // Follow the redirect chain manually, up to 3 levels.
    // Handles unencoded spaces in Location headers that reqwest won't parse.
    let mut current_response = response;
    for redirect_level in 0..3 {
        if !current_response.status().is_redirection() {
            return Ok(current_response);
        }
        let location = current_response.headers().get("location")
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_string();
        if location.is_empty() {
            return Ok(current_response);
        }
        // Resolve the redirect URL, whether the Location header is absolute or relative
        let resolved_url = if location.starts_with("http://") || location.starts_with("https://") {
            encode_url(&location)
        } else {
            // Relative redirect: resolve it against the current request URL
            match url::Url::parse(request_url) {
                Ok(base) => match base.join(&location) {
                    Ok(u) => u.to_string(),
                    Err(_) => encode_url(&location),
                },
                Err(_) => encode_url(&location),
            }
        };
        log.log(&format!(
            "  MANUAL_REDIRECT [{}]: {} → {}",
            redirect_level + 1, original_url, resolved_url
        ));
        current_response = client
            .get(&resolved_url)
            .header("User-Agent", "AAO-Offline-Player/0.1")
            .timeout(PER_ASSET_TIMEOUT)
            .send()
            .await
            .map_err(|e| format!("Failed to follow redirect to {}: {}", resolved_url, e))?;
    }

    Ok(current_response)
}
