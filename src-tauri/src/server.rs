//! HTTP server that serves the AAO game engine and case assets.
//!
//! Routes:
//!   GET /player.html              → engine/player.html
//!   GET /bridge.js                → engine/bridge.js
//!   GET /Javascript/*             → engine/Javascript/*
//!   GET /CSS/*                    → engine/CSS/*
//!   GET /Languages/*              → engine/Languages/*
//!   GET /img/*                    → engine/img/*
//!   GET /defaults/*               → engine/defaults/*
//!   GET /case/{id}/*              → engine/case/{id}/*
//!   GET /assets/*                 → engine/assets/* (for current case)
//!
//! All paths resolve against a configurable base directory.

use crate::downloader::asset_paths::is_data_path;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tiny_http::{Header, Response, Server};

/// Result of serving a file request. Plain data with no tiny_http dependency.
pub(crate) struct ServeResult {
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub data: Vec<u8>,
}

impl ServeResult {
    /// Look up a header value using a case-insensitive key.
    #[cfg(test)]
    fn header(&self, key: &str) -> Option<&str> {
        let key_lower = key.to_lowercase();
        self.headers
            .iter()
            .find(|(k, _)| k.to_lowercase() == key_lower)
            .map(|(_, v)| v.as_str())
    }
}

/// Turn a ServeResult into an http::Response for Tauri's protocol handler.
pub(crate) fn serve_result_to_response(result: ServeResult) -> tauri::http::Response<Vec<u8>> {
    let mut builder = tauri::http::Response::builder().status(result.status);
    for (key, value) in &result.headers {
        builder = builder.header(key.as_str(), value.as_str());
    }
    builder.body(result.data).unwrap_or_else(|_| {
        tauri::http::Response::builder()
            .status(500)
            .body(Vec::new())
            .unwrap()
    })
}

/// Serve a file request as a pure function with no tiny_http dependency.
///
/// Covers GET (200/404/500), OPTIONS (204 with CORS), and Range requests (206/416).
/// Returns a `ServeResult` holding status, headers, and body bytes.
pub(crate) fn serve_file(
    config: &ServerConfig,
    url_path: &str,
    method: &str,
    range_header: Option<&str>,
) -> ServeResult {
    if method.eq_ignore_ascii_case("OPTIONS") {
        return handle_options_preflight();
    }

    // Normalize the URL path.
    let clean_path = url_path.split('?').next().unwrap_or(url_path);
    let decoded = url_decode(clean_path);
    let relative = decoded.trim_start_matches('/');
    let relative = sanitize_path(relative);

    // Map the path to a file on disk.
    let file_path = match resolve_path(config, &relative) {
        Some(p) if p.is_file() => p,
        _ => return ServeResult {
            status: 404,
            headers: vec![("Access-Control-Allow-Origin".into(), "*".into())],
            data: b"404 Not Found".to_vec(),
        },
    };

    // Read file metadata.
    let file_size = match fs::metadata(&file_path) {
        Ok(m) => m.len() as usize,
        Err(_) => return ServeResult {
            status: 500,
            headers: vec![],
            data: b"500 Internal Server Error".to_vec(),
        },
    };

    // MIME type, cache policy, and base headers.
    let mime = mime_type(&file_path);
    let cache_value = if relative.starts_with("case/") || relative.starts_with("defaults/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    let is_media = mime.starts_with("audio/") || mime.starts_with("video/") || mime.starts_with("image/");
    let mut headers = vec![
        ("Content-Type".into(), mime.to_string()),
        ("Access-Control-Allow-Origin".into(), "*".into()),
        ("Cache-Control".into(), cache_value.into()),
    ];
    if is_media {
        headers.push(("Accept-Ranges".into(), "bytes".into()));
    }

    // Hand off to the range or full-file handler.
    if let Some(range_str) = range_header {
        return handle_range_request(&file_path, file_size, headers, range_str);
    }
    handle_full_response(&file_path, file_size, headers)
}

/// Produce a 204 CORS preflight response for OPTIONS requests.
fn handle_options_preflight() -> ServeResult {
    ServeResult {
        status: 204,
        headers: vec![
            ("Access-Control-Allow-Origin".into(), "*".into()),
            ("Access-Control-Allow-Methods".into(), "GET, OPTIONS".into()),
            ("Access-Control-Allow-Headers".into(), "Range, Content-Type".into()),
            ("Access-Control-Expose-Headers".into(), "Content-Range, Content-Length".into()),
        ],
        data: Vec::new(),
    }
}

/// Serve a byte-range slice of a file for an HTTP Range request.
///
/// Returns 206 Partial Content with the requested slice, 416 Range Not Satisfiable
/// when the range is invalid, or 500 when the file can't be opened or read.
///
/// `headers` must already hold Content-Type, CORS, Cache-Control, and
/// Accept-Ranges. This function appends Content-Range and Content-Length.
fn handle_range_request(
    file_path: &Path,
    file_size: usize,
    mut headers: Vec<(String, String)>,
    range_str: &str,
) -> ServeResult {
    let Some((start, end)) = parse_range(range_str, file_size) else {
        return ServeResult {
            status: 416,
            headers: vec![
                ("Content-Range".into(), format!("bytes */{}", file_size)),
                ("Access-Control-Allow-Origin".into(), "*".into()),
            ],
            data: Vec::new(),
        };
    };

    use std::io::{Read, Seek, SeekFrom};
    let slice = match std::fs::File::open(file_path) {
        Ok(mut f) => {
            let len = end - start + 1;
            let mut buf = vec![0u8; len];
            if f.seek(SeekFrom::Start(start as u64)).is_err() {
                return ServeResult { status: 500, headers: vec![], data: b"Seek failed".to_vec() };
            }
            if f.read_exact(&mut buf).is_err() {
                return ServeResult { status: 500, headers: vec![], data: b"Read failed".to_vec() };
            }
            buf
        }
        Err(_) => return ServeResult {
            status: 500,
            headers: vec![],
            data: b"500 Internal Server Error".to_vec(),
        },
    };

    headers.push(("Content-Range".into(), format!("bytes {}-{}/{}", start, end, file_size)));
    headers.push(("Content-Length".into(), slice.len().to_string()));
    ServeResult { status: 206, headers, data: slice }
}

/// Serve the full contents of a file with HTTP 200 OK.
///
/// Returns 500 when the file can't be read. `headers` must already hold
/// Content-Type, CORS, and Cache-Control; this function appends Content-Length.
fn handle_full_response(
    file_path: &Path,
    file_size: usize,
    mut headers: Vec<(String, String)>,
) -> ServeResult {
    match fs::read(file_path) {
        Ok(data) => {
            headers.push(("Content-Length".into(), file_size.to_string()));
            ServeResult { status: 200, headers, data }
        }
        Err(_) => ServeResult {
            status: 500,
            headers: vec![],
            data: b"500 Internal Server Error".to_vec(),
        },
    }
}

/// Parse an HTTP Range header into inclusive (start, end) byte positions.
/// Returns None when the range is invalid or can't be satisfied for the file size.
fn parse_range(range_str: &str, file_size: usize) -> Option<(usize, usize)> {
    let range_str = range_str.trim();
    let spec = range_str.strip_prefix("bytes=")?;

    if let Some(suffix) = spec.strip_prefix('-') {
        // bytes=-N: the last N bytes
        let n: usize = suffix.trim().parse().ok()?;
        if n == 0 || n > file_size {
            return None;
        }
        let start = file_size - n;
        Some((start, file_size - 1))
    } else if spec.ends_with('-') {
        // bytes=N-: from N to EOF
        let start: usize = spec.trim_end_matches('-').trim().parse().ok()?;
        if start >= file_size {
            return None;
        }
        Some((start, file_size - 1))
    } else {
        // bytes=N-M: explicit range
        let mut parts = spec.splitn(2, '-');
        let start: usize = parts.next()?.trim().parse().ok()?;
        let end: usize = parts.next()?.trim().parse().ok()?;
        if start > end || start >= file_size {
            return None;
        }
        let end = end.min(file_size - 1);
        Some((start, end))
    }
}

/// Look up the MIME type from a file extension.
pub(crate) fn mime_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase()
        .as_str()
    {
        "html" => "text/html; charset=utf-8",
        "js" => "application/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "mp3" => "audio/mpeg",
        "ogg" | "oga" => "audio/ogg",
        "opus" => "audio/opus",
        "wav" => "audio/wav",
        "m4a" | "aac" => "audio/mp4",
        "flac" => "audio/flac",
        "mid" | "midi" => "audio/midi",
        "webm" => "video/webm",
        "mp4" | "m4v" => "video/mp4",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "ico" => "image/x-icon",
        "xml" => "application/xml",
        "txt" => "text/plain; charset=utf-8",
        "zip" => "application/zip",
        _ => "application/octet-stream",
    }
}

/// Settings for the asset server.
pub struct ServerConfig {
    /// Base directory holding engine files (player.html, Javascript/, CSS/, etc.).
    /// On Android and iOS this is the read-only bundled resources directory.
    pub engine_dir: PathBuf,
    /// Writable data directory holding case/, defaults/, plugins/ and config.json.
    pub data_dir: PathBuf,
}

/// Handle for the localhost HTTP server, used for audio on Android and migration on desktop.
///
/// Holds the shutdown flag that signals the server thread to stop. `Drop` stops
/// the thread automatically when the handle goes away, such as when Tauri drops
/// managed `AppPaths` state on exit.
pub struct LocalhostServer {
    port: u16,
    shutdown: Arc<AtomicBool>,
}

impl LocalhostServer {
    /// Return the port the localhost server listens on.
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Tell the server thread to stop and unblock it right away.
    ///
    /// The thread exits within one poll cycle: immediately with the dummy
    /// connection, or in at most 200 ms without it.
    pub fn stop(&self) {
        self.shutdown.store(true, Ordering::Relaxed);
        // Open a dummy TCP connection to wake recv_timeout() at once instead of
        // waiting up to 200 ms for the poll timeout.
        let _ = std::net::TcpStream::connect(format!("127.0.0.1:{}", self.port));
    }
}

impl Drop for LocalhostServer {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Launch the localhost HTTP server on a named background thread.
///
/// Returns a `LocalhostServer` handle whose `Drop` implementation stops the
/// thread. Every file goes through `serve_file()`, which serves audio on
/// Android around the Chromium custom-protocol Range bug and handles
/// localStorage migration on desktop.
pub fn start_server(config: ServerConfig) -> Result<LocalhostServer, crate::error::AppError> {
    // Bind atomically to an ephemeral port. Binding 127.0.0.1:0 lets the OS pick
    // the port and hand the listener straight to tiny_http. The old portpicker
    // probe (bind, release, re-bind) left a TOCTOU window where another process
    // could grab the port (os error 10048), seen in CI parallel tests on v1.3.4.
    let listener = std::net::TcpListener::bind("127.0.0.1:0")
        .map_err(|e| format!("Failed to bind localhost server listener: {}", e))?;
    let port = listener
        .local_addr()
        .map_err(|e| format!("Failed to read localhost server port: {}", e))?
        .port();

    // Using explicit 127.0.0.1 avoids localhost resolving to [::1] on some systems.
    let server = Server::from_listener(listener, None)
        .map_err(|e| format!("Failed to start localhost server on port {}: {}", port, e))?;

    let config = Arc::new(config);
    let shutdown = Arc::new(AtomicBool::new(false));
    let shutdown_clone = Arc::clone(&shutdown);

    std::thread::Builder::new()
        .name("localhost-server".into())
        .spawn(move || {
            loop {
                if shutdown_clone.load(Ordering::Relaxed) {
                    break;
                }
                match server.recv_timeout(std::time::Duration::from_millis(200)) {
                    Ok(Some(request)) => {
                        // Handle inline; there's only one path to serve and it's cheap.
                        handle_request(request, &config);
                    }
                    Ok(None) => {
                        // Poll timed out; loop back and check the shutdown flag.
                    }
                    Err(_) => break, // Server closed or hit an I/O error.
                }
            }
            log::debug!("Localhost server stopped");
        })
        .map_err(|e| format!("Failed to spawn localhost server thread: {}", e))?;

    Ok(LocalhostServer { port, shutdown })
}

/// HTTP request handler for the tiny_http localhost server.
///
/// On desktop this server runs only during the one-time localStorage migration.
/// On Android it stays running to serve audio files, working around a
/// Chromium WebView bug in which `shouldInterceptRequest` (used by the custom
/// `aao://` protocol) mangles Range responses for media and makes `<audio>`
/// element requests fail with `net::ERR_FAILED`.
/// See: <https://issues.chromium.org/issues/40739128>
///
/// Calls the same `serve_file()` as the `aao://` protocol handler, so file
/// types, Range requests, CORS, and MIME handling behave the same.
fn handle_request(request: tiny_http::Request, config: &ServerConfig) {
    let url_path = request.url().to_string();
    let method = request.method().as_str().to_string();

    // Pull out the Range header when present, for audio streaming.
    let range = request.headers().iter()
        .find(|h| h.field.as_str().to_ascii_lowercase() == "range")
        .map(|h| h.value.as_str().to_string());

    let result = serve_file(config, &url_path, &method, range.as_deref());

    // Convert ServeResult into a tiny_http::Response.
    let data_len = result.data.len();
    let mut headers = Vec::new();
    for (key, value) in &result.headers {
        if let Ok(h) = Header::from_bytes(key.as_bytes(), value.as_bytes()) {
            headers.push(h);
        }
    }
    let response = Response::new(
        tiny_http::StatusCode(result.status),
        headers,
        std::io::Cursor::new(result.data),
        Some(data_len),
        None,
    );
    let _ = request.respond(response);
}

/// Resolves URL paths to filesystem paths for serving requests.
///
/// Routes user data (see `asset_paths::is_data_path`) to `data_dir` and static
/// engine files (JS, CSS, HTML, img, Languages) to `engine_dir`. The two are the
/// same folder on Windows and mobile; on Linux the engine is read-only inside the
/// package and data_dir is a separate writable folder.
///
/// Resolves a sanitized relative path against `data_dir` or `engine_dir`, with the optional
/// case-insensitive fallback used on case-sensitive filesystems and VFS
/// pointer chasing at the end.
pub(crate) struct PathResolver {
    engine_dir: PathBuf,
    data_dir: PathBuf,
    #[cfg(not(target_os = "windows"))]
    case_insensitive: bool,
}

impl PathResolver {
    pub fn new(engine_dir: PathBuf, data_dir: PathBuf) -> Self {
        Self {
            engine_dir,
            data_dir,
            #[cfg(not(target_os = "windows"))]
            case_insensitive: true,
        }
    }

    pub fn resolve(&self, relative: &str) -> Option<PathBuf> {
        if relative.is_empty() || relative == "/" {
            let path = self.engine_dir.join("player.html");
            return if path.is_file() { Some(path) } else { None };
        }

        if relative.contains("..") {
            return None;
        }

        // Pipeline: locate a candidate file, then resolve VFS pointers at the end.
        let mut candidate: Option<PathBuf> = None;

        // User data comes from the writable data directory.
        if is_data_path(relative) {
            let path = self.data_dir.join(relative);
            if path.is_file() {
                candidate = Some(path);
            }
            // Fall through to engine_dir in case defaults are bundled there (future-proof)
        }

        // Static engine files (JS, CSS, HTML, img, Languages) come from engine_dir.
        if candidate.is_none() {
            let path = self.engine_dir.join(relative);
            if path.is_file() {
                candidate = Some(path);
            }
        }

        // Case-insensitive fallback for the case-sensitive Linux and Android filesystems.
        #[cfg(not(target_os = "windows"))]
        if candidate.is_none() && self.case_insensitive {
            let base = if is_data_path(relative) {
                self.data_dir.join(relative)
            } else {
                self.engine_dir.join(relative)
            };
            candidate = case_insensitive_resolve(&base);
        }

        // VFS pointer resolution follows aliases to the real file, including multi-hop chains.
        if let Some(path) = candidate {
            let resolved =
                crate::downloader::vfs::resolve_path(&path, &self.data_dir, &self.engine_dir);
            // When a VFS pointer's target is missing, resolve_path returns the pointer
            // itself. Don't serve the pointer content; return 404 instead.
            if resolved == path {
                if crate::downloader::vfs::read_vfs_pointer(&path).is_some() {
                    return None; // Broken pointer.
                }
            }
            if resolved.is_file() {
                return Some(resolved);
            }
            return None;
        }

        None
    }
}

/// Resolve a URL path to a filesystem path; a thin wrapper around [`PathResolver`].
pub(crate) fn resolve_path(config: &ServerConfig, relative: &str) -> Option<PathBuf> {
    PathResolver::new(config.engine_dir.clone(), config.data_dir.clone()).resolve(relative)
}

/// Resolve a file case-insensitively. When the candidate path doesn't exist
/// with the exact case, scan its parent directory for a case-insensitive match.
#[cfg(not(target_os = "windows"))]
fn case_insensitive_resolve(candidate: &std::path::Path) -> Option<PathBuf> {
    let parent = candidate.parent()?;
    if !parent.is_dir() {
        return None;
    }
    let target_name = candidate.file_name()?.to_string_lossy().to_lowercase();
    for entry in std::fs::read_dir(parent).ok()?.flatten() {
        if entry.file_name().to_string_lossy().to_lowercase() == target_name {
            let path = entry.path();
            if path.is_file() {
                return Some(path);
            }
        }
    }
    None
}

/// Canonical path normalization. Calls the shared normalize_path helper
/// in downloader::paths so the server and downloader normalize paths identically.
pub(crate) fn sanitize_path(path: &str) -> String {
    crate::downloader::paths::normalize_path(path)
}

/// Decode URL paths, handling only %XX sequences.
///
/// NOTE: `+` stays a literal character. In URL paths, `+` is literal. Only in
/// query strings (application/x-www-form-urlencoded) does `+` mean a space.
/// URL paths encode spaces as `%20`.
pub(crate) fn url_decode(input: &str) -> String {
    percent_encoding::percent_decode_str(input)
        .decode_utf8_lossy()
        .into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Test helper that builds a ServerConfig with both directories pointing to the same path.
    fn test_config(dir: &Path) -> ServerConfig {
        ServerConfig {
            engine_dir: dir.to_path_buf(),
            data_dir: dir.to_path_buf(),
        }
    }

    #[test]
    fn test_url_decode_percent_encoding() {
        assert_eq!(url_decode("/path%20with%20spaces"), "/path with spaces");
        assert_eq!(url_decode("Ace%20Attorney%3A%20Miles"), "Ace Attorney: Miles");
    }

    /// In URL paths `+` is a literal character, not a space.
    /// Query strings (application/x-www-form-urlencoded) are the only place `+` means space.
    /// url_decode works on URL paths, so `+` has to stay `+`.
    #[test]
    fn test_url_decode_plus_stays_literal() {
        assert_eq!(url_decode("hello+world"), "hello+world");
        assert_eq!(url_decode("/assets/pioggia+car-123.mp3"), "/assets/pioggia+car-123.mp3");
    }

    #[test]
    fn test_url_decode_passthrough() {
        assert_eq!(url_decode("/simple/path.jpg"), "/simple/path.jpg");
    }

    #[test]
    fn test_url_decode_invalid_utf8_is_lossy() {
        // %80%81 aren't valid UTF-8 start bytes; the decoder should emit replacement chars, not panic
        let result = url_decode("/path/%80%81/file.gif");
        assert!(result.contains('\u{FFFD}') || result.contains('�'),
            "Invalid UTF-8 should produce replacement character, got: {:?}", result);
        assert!(result.contains("file.gif"), "Rest of path should be preserved");
    }

    #[test]
    fn test_sanitize_path_colons() {
        assert_eq!(
            sanitize_path("defaults/music/AA Investigations : ME2/song.mp3"),
            "defaults/music/AA Investigations _ ME2/song.mp3"
        );
    }

    #[test]
    fn test_sanitize_path_no_change() {
        let path = "defaults/images/backgrounds/Court.jpg";
        assert_eq!(sanitize_path(path), path);
    }

    #[test]
    fn test_url_decode_then_sanitize() {
        // Mirrors the server: decode the URL, trim the leading /, then sanitize
        let url = "/defaults/music/Ace%20Attorney%20Investigations%20%3A%20Miles/song.mp3";
        let decoded = url_decode(url);
        assert_eq!(decoded, "/defaults/music/Ace Attorney Investigations : Miles/song.mp3");
        let relative = decoded.trim_start_matches('/');
        let sanitized = sanitize_path(relative);
        assert_eq!(sanitized, "defaults/music/Ace Attorney Investigations _ Miles/song.mp3");
    }

    #[test]
    fn test_mime_type() {
        assert_eq!(mime_type(Path::new("file.html")), "text/html; charset=utf-8");
        assert_eq!(mime_type(Path::new("file.js")), "application/javascript; charset=utf-8");
        assert_eq!(mime_type(Path::new("file.png")), "image/png");
        assert_eq!(mime_type(Path::new("file.gif")), "image/gif");
        assert_eq!(mime_type(Path::new("file.mp3")), "audio/mpeg");
        assert_eq!(mime_type(Path::new("file.svg")), "image/svg+xml");
        assert_eq!(mime_type(Path::new("file.unknown")), "application/octet-stream");
    }

    // --- Regression tests: resolve_path security and correctness ---

    #[test]
    fn test_resolve_path_blocks_traversal() {
        let dir = tempfile::tempdir().unwrap();
        let config = test_config(dir.path());
        assert!(resolve_path(&config, "../etc/passwd").is_none());
        assert!(resolve_path(&config, "foo/../../etc/passwd").is_none());
    }

    #[test]
    fn test_resolve_path_empty_serves_player_html() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("player.html"), "test").unwrap();
        let config = test_config(dir.path());
        let path = resolve_path(&config, "");
        assert!(path.is_some());
        assert!(path.unwrap().ends_with("player.html"));
    }

    #[test]
    fn test_resolve_path_serves_existing_file() {
        let dir = tempfile::tempdir().unwrap();
        let sub = dir.path().join("Javascript");
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("test.js"), "// js").unwrap();
        let config = test_config(dir.path());
        let path = resolve_path(&config, "Javascript/test.js");
        assert!(path.is_some());
    }

    #[test]
    fn test_resolve_path_returns_none_for_missing() {
        let dir = tempfile::tempdir().unwrap();
        let config = test_config(dir.path());
        assert!(resolve_path(&config, "nonexistent/file.txt").is_none());
    }

    /// Regression: music paths containing colons must be sanitized before resolve.
    /// The server pipeline goes url_decode, then sanitize_path, then resolve_path.
    /// This test runs that pipeline on a realistic AAO music path.
    #[test]
    fn test_full_pipeline_music_path_with_colon() {
        let dir = tempfile::tempdir().unwrap();
        // Create the file under its sanitized name (colon becomes underscore)
        let music_dir = dir.path().join("defaults/music/Ace Attorney Investigations _ Miles Edgeworth 2");
        std::fs::create_dir_all(&music_dir).unwrap();
        std::fs::write(music_dir.join("117 Lamenting People.mp3"), "audio").unwrap();

        let config = test_config(dir.path());

        // Simulate the server pipeline.
        let url = "/defaults/music/Ace%20Attorney%20Investigations%20%3A%20Miles%20Edgeworth%202/117%20Lamenting%20People.mp3";
        let decoded = url_decode(url);
        let relative = decoded.trim_start_matches('/');
        let sanitized = sanitize_path(relative);
        let path = resolve_path(&config, &sanitized);

        assert!(path.is_some(), "Server must resolve sanitized music path");
        assert!(path.unwrap().is_file());
    }

    /// Regression test: `sanitize_path` in server.rs has to match asset_resolver::sanitize_path.
    /// Both replace the same set of characters: : * ? " < > |
    #[test]
    fn test_sanitize_path_matches_asset_resolver() {
        let test_cases = [
            "Ace Attorney Investigations : Miles Edgeworth 2/song.mp3",
            "file*name?.txt",
            "path\"with<angles>and|pipes",
            "normal/path/no-special.jpg",
        ];
        for input in &test_cases {
            let server_result = sanitize_path(input);
            // Verify the same replacement rule: every : * ? " < > | becomes _
            let expected: String = input.chars().map(|c| match c {
                ':' | '*' | '?' | '"' | '<' | '>' | '|' => '_',
                _ => c,
            }).collect();
            assert_eq!(server_result, expected, "Mismatch for input: {}", input);
        }
    }

    /// Regression: files with `+` in their names must be served correctly.
    /// aaoffline imports copy filenames as-is, so a name can contain `+`.
    /// The server must not decode `+` as a space when resolving file paths.
    #[test]
    fn test_full_pipeline_file_with_plus_in_name() {
        let dir = tempfile::tempdir().unwrap();
        let assets_dir = dir.path().join("case/102059/assets");
        std::fs::create_dir_all(&assets_dir).unwrap();
        std::fs::write(assets_dir.join("pioggia+car-123456.mp3"), "audio").unwrap();

        let config = test_config(dir.path());

        // Simulate the server pipeline: the browser sends + literally in the URL path
        let url = "/case/102059/assets/pioggia+car-123456.mp3";
        let decoded = url_decode(url);
        let relative = decoded.trim_start_matches('/');
        let sanitized = sanitize_path(relative);
        let path = resolve_path(&config, &sanitized);

        assert!(path.is_some(), "Server must resolve files with + in their name");
        assert!(path.unwrap().is_file());
    }

    /// Regression: case asset paths under case/{id}/ resolve correctly.
    #[test]
    fn test_resolve_path_case_assets() {
        let dir = tempfile::tempdir().unwrap();
        let case_dir = dir.path().join("case/123/assets");
        std::fs::create_dir_all(&case_dir).unwrap();
        std::fs::write(case_dir.join("icon-abc123.png"), "img").unwrap();

        let config = test_config(dir.path());
        let path = resolve_path(&config, "case/123/assets/icon-abc123.png");
        assert!(path.is_some());
        assert!(path.unwrap().is_file());
    }

    /// Regression: default sprite paths resolve correctly even in deeply nested directories.
    #[test]
    fn test_resolve_path_default_sprites() {
        let dir = tempfile::tempdir().unwrap();

        // Create the sprite directory layout the engine expects
        let chars_dir = dir.path().join("defaults/images/chars/Apollo");
        std::fs::create_dir_all(&chars_dir).unwrap();
        std::fs::write(chars_dir.join("1.gif"), "gif data").unwrap();

        let still_dir = dir.path().join("defaults/images/charsStill/Apollo");
        std::fs::create_dir_all(&still_dir).unwrap();
        std::fs::write(still_dir.join("1.gif"), "gif data").unwrap();

        let startup_dir = dir.path().join("defaults/images/charsStartup/Apollo");
        std::fs::create_dir_all(&startup_dir).unwrap();
        std::fs::write(startup_dir.join("3.gif"), "gif data").unwrap();

        let config = test_config(dir.path());

        // Check the talking sprite
        let path = resolve_path(&config, "defaults/images/chars/Apollo/1.gif");
        assert!(path.is_some(), "Must resolve talking sprite");
        assert!(path.unwrap().is_file());

        // Check the still sprite
        let path = resolve_path(&config, "defaults/images/charsStill/Apollo/1.gif");
        assert!(path.is_some(), "Must resolve still sprite");
        assert!(path.unwrap().is_file());

        // Check the startup sprite
        let path = resolve_path(&config, "defaults/images/charsStartup/Apollo/3.gif");
        assert!(path.is_some(), "Must resolve startup sprite");
        assert!(path.unwrap().is_file());
    }

    /// Regression: voice files resolve correctly.
    #[test]
    fn test_resolve_path_default_voices() {
        let dir = tempfile::tempdir().unwrap();
        let voices_dir = dir.path().join("defaults/voices");
        std::fs::create_dir_all(&voices_dir).unwrap();
        std::fs::write(voices_dir.join("voice_singleblip_1.opus"), "audio").unwrap();

        let config = test_config(dir.path());
        let path = resolve_path(&config, "defaults/voices/voice_singleblip_1.opus");
        assert!(path.is_some(), "Must resolve voice file");
        assert!(path.unwrap().is_file());
    }

    // =====================================================================
    // Integration tests for the full HTTP server (regression baseline).
    // Each test starts the real server and sends HTTP requests to check its
    // end-to-end behavior. They record the behavior from before the performance
    // work (multi-threading, caching, keep-alive).
    // =====================================================================

    /// Helper that sends a blocking HTTP GET to the test server.
    /// Gives back (status_code, headers as lowercase key-value pairs, body bytes).
    fn http_get(port: u16, path: &str) -> (u16, Vec<(String, String)>, Vec<u8>) {
        http_request(port, path, None)
    }

    fn http_get_range(port: u16, path: &str, range: &str) -> (u16, Vec<(String, String)>, Vec<u8>) {
        http_request(port, path, Some(range))
    }

    fn http_request(port: u16, path: &str, range: Option<&str>) -> (u16, Vec<(String, String)>, Vec<u8>) {
        use std::io::{Read, Write};
        use std::net::TcpStream;
        use std::time::Duration;

        let mut stream = TcpStream::connect(format!("localhost:{}", port)).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(5)))
            .unwrap();

        // HTTP/1.0 makes the server close the connection after the response
        let mut request = format!(
            "GET {} HTTP/1.0\r\nHost: localhost:{}\r\n",
            path, port
        );
        if let Some(range) = range {
            request.push_str(&format!("Range: {}\r\n", range));
        }
        request.push_str("\r\n");
        stream.write_all(request.as_bytes()).unwrap();

        let mut response = Vec::new();
        stream.read_to_end(&mut response).unwrap();

        // Locate the header/body boundary
        let boundary = response
            .windows(4)
            .position(|w| w == b"\r\n\r\n")
            .unwrap_or(response.len());

        let header_section = String::from_utf8_lossy(&response[..boundary]).to_string();
        let body = if boundary + 4 <= response.len() {
            response[boundary + 4..].to_vec()
        } else {
            Vec::new()
        };

        let mut lines = header_section.lines();
        let status_line = lines.next().unwrap_or("");
        let status_code: u16 = status_line
            .split_whitespace()
            .nth(1)
            .and_then(|s| s.parse().ok())
            .unwrap_or(0);

        let headers: Vec<(String, String)> = lines
            .filter_map(|line| {
                let mut parts = line.splitn(2, ": ");
                let key = parts.next()?.to_lowercase();
                let value = parts.next()?.to_string();
                Some((key, value))
            })
            .collect();

        (status_code, headers, body)
    }

    /// Helper that reads one header value with a case-insensitive key.
    fn get_header<'a>(headers: &'a [(String, String)], key: &str) -> Option<&'a str> {
        let key_lower = key.to_lowercase();
        headers
            .iter()
            .find(|(k, _)| k == &key_lower)
            .map(|(_, v)| v.as_str())
    }

    /// Create a localhost test server with minimal fixture files.
    /// Returns `(port, TempDir, LocalhostServer)`. Keep all three alive for the
    /// test; dropping `LocalhostServer` stops the server thread cleanly.
    fn setup_localhost_server() -> (u16, tempfile::TempDir, LocalhostServer) {
        let dir = tempfile::tempdir().unwrap();
        // Create fixture files; the server now routes every file through serve_file()
        std::fs::write(
            dir.path().join("localstorage_migrate.html"),
            "<html><script>/* migration */</script></html>",
        ).unwrap();
        std::fs::write(dir.path().join("player.html"), "<html>player</html>").unwrap();
        let js_dir = dir.path().join("Javascript");
        std::fs::create_dir_all(&js_dir).unwrap();
        std::fs::write(js_dir.join("test.js"), "// js").unwrap();

        let config = test_config(dir.path());
        let ms = start_server(config).expect("test: failed to start server");
        std::thread::sleep(std::time::Duration::from_millis(50));
        let port = ms.port();
        (port, dir, ms)
    }

    // =================================================================
    // Localhost server end-to-end tests
    // =================================================================

    #[test]
    fn test_localhost_server_serves_migrate_html() {
        let (port, _dir, _ms) = setup_localhost_server();
        let (status, headers, body) = http_get(port, "/localstorage_migrate.html");
        assert_eq!(status, 200);
        assert!(String::from_utf8_lossy(&body).contains("migration"));
        assert_eq!(get_header(&headers, "content-type"), Some("text/html; charset=utf-8"));
        assert_eq!(get_header(&headers, "access-control-allow-origin"), Some("*"));
    }

    #[test]
    fn test_localhost_server_audio_range_for_seek() {
        let dir = tempfile::tempdir().unwrap();
        let music_dir = dir.path().join("defaults/music");
        std::fs::create_dir_all(&music_dir).unwrap();
        let audio: Vec<u8> = (0..200).map(|i| i as u8).collect();
        std::fs::write(music_dir.join("song.mp3"), &audio).unwrap();
        let ms = start_server(test_config(dir.path())).expect("test: failed to start server");
        std::thread::sleep(std::time::Duration::from_millis(50));
        let (status, headers, body) = http_get_range(ms.port(), "/defaults/music/song.mp3", "bytes=10-19");
        assert_eq!(status, 206);
        assert_eq!(get_header(&headers, "accept-ranges"), Some("bytes"));
        assert_eq!(get_header(&headers, "content-range"), Some("bytes 10-19/200"));
        assert_eq!(get_header(&headers, "content-length"), Some("10"));
        assert_eq!(get_header(&headers, "content-type"), Some("audio/mpeg"));
        assert_eq!(body, audio[10..20]);
    }

    #[test]
    fn test_localhost_server_strips_query_string() {
        let (port, _dir, _ms) = setup_localhost_server();
        let (status, _, body) = http_get(port, "/localstorage_migrate.html?id=abc123");
        assert_eq!(status, 200);
        assert!(String::from_utf8_lossy(&body).contains("migration"));
    }

    #[test]
    fn test_server_serves_player_html() {
        let (port, _dir, _ms) = setup_localhost_server();
        // The fixture from setup already contains player.html
        let (status, _, _) = http_get(port, "/player.html");
        assert_eq!(status, 200);
    }

    /// Regression from the v1.3.4 CI failure: start_server must bind atomically.
    /// The old portpicker probe (bind, release, re-bind) had a TOCTOU window
    /// where a concurrent test grabbed the port (os error 10048). With atomic
    /// binding, many parallel startups must all succeed and every server must respond.
    #[test]
    fn test_start_server_parallel_no_port_collision() {
        let mut handles = Vec::new();
        for _ in 0..8 {
            handles.push(std::thread::spawn(|| {
                let dir = tempfile::tempdir().unwrap();
                std::fs::write(dir.path().join("player.html"), "<html>player</html>").unwrap();
                let config = test_config(dir.path());
                let ms = start_server(config)
                    .expect("parallel start_server must not fail with port collision");
                let (status, _, _) = http_get(ms.port(), "/player.html");
                (ms.port(), status)
            }));
        }
        let results: Vec<(u16, u16)> = handles
            .into_iter()
            .map(|h| h.join().unwrap())
            .collect();
        let ports: std::collections::HashSet<u16> = results.iter().map(|(p, _)| *p).collect();
        assert_eq!(ports.len(), results.len(), "parallel servers must get distinct ports");
        for (_, status) in results {
            assert_eq!(status, 200, "each parallel server must respond");
        }
    }

    /// Regression: start_server returns a port that is bound at creation time
    /// under the atomic bind contract, with no gap between picking and binding.
    #[test]
    fn test_start_server_port_bound_immediately() {
        let (port, _dir, _ms) = setup_localhost_server();
        let stream = std::net::TcpStream::connect(format!("127.0.0.1:{}", port))
            .expect("port returned by start_server must be reachable immediately");
        drop(stream);
    }

    #[test]
    fn test_server_serves_root_as_player_html() {
        let (port, _dir, _ms) = setup_localhost_server();
        // Root "/" resolves through serve_file() to player.html
        let (status, _, _) = http_get(port, "/");
        assert_eq!(status, 200);
    }

    #[test]
    fn test_server_returns_404_for_missing_files() {
        let (port, _dir, _ms) = setup_localhost_server();
        let (status, _, _) = http_get(port, "/Javascript/nonexistent.js");
        assert_eq!(status, 404);
    }

    #[test]
    fn test_server_returns_404_for_missing_case_assets() {
        let (port, _dir, _ms) = setup_localhost_server();
        let (status, _, _) = http_get(port, "/case/123/trial_data.json");
        assert_eq!(status, 404);
    }

    #[test]
    fn test_server_returns_404_for_missing_defaults() {
        let (port, _dir, _ms) = setup_localhost_server();
        let (status, _, _) = http_get(port, "/defaults/images/chars/Apollo/1.gif");
        assert_eq!(status, 404);
    }

    /// Regression: LocalhostServer::port() reports the port the server listens on.
    #[test]
    fn test_localhost_server_port_matches() {
        let (port, _dir, ms) = setup_localhost_server();
        assert_eq!(ms.port(), port);
        assert!(port > 0);
    }

    /// Regression: stop() makes the server stop accepting new connections.
    ///
    /// After stop(), a fresh TCP connect to the port must fail with connection
    /// refused, proving the thread exited and the port was released.
    #[test]
    fn test_localhost_server_stop_releases_port() {
        let (port, _dir, ms) = setup_localhost_server();
        // Sanity check: the server accepts requests before stop()
        let (status, _, _) = http_get(port, "/localstorage_migrate.html");
        assert_eq!(status, 200, "Server must be reachable before stop()");

        ms.stop();
        // Allow the thread up to 500 ms to exit
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(500);
        let mut stopped = false;
        while std::time::Instant::now() < deadline {
            if std::net::TcpStream::connect(format!("127.0.0.1:{}", port)).is_err() {
                stopped = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(stopped, "Server must stop accepting connections after stop()");
    }

    /// Regression: Drop calls stop(), so dropping LocalhostServer leaks no thread.
    ///
    /// Checks that the port is released once the handle leaves scope.
    #[test]
    fn test_localhost_server_drop_stops_server() {
        let (port, _dir) = {
            let (port, dir, ms) = setup_localhost_server();
            // Sanity check: the server responds while still in scope
            let (status, _, _) = http_get(port, "/localstorage_migrate.html");
            assert_eq!(status, 200, "Server must be reachable before drop");
            let _ = ms; // Explicit binding to mark the drop point.
            (port, dir)
            // ms drops here, which calls stop()
        };
        // Allow the thread up to 500 ms to exit
        let deadline = std::time::Instant::now() + std::time::Duration::from_millis(500);
        let mut stopped = false;
        while std::time::Instant::now() < deadline {
            if std::net::TcpStream::connect(format!("127.0.0.1:{}", port)).is_err() {
                stopped = true;
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert!(stopped, "Server must stop when LocalhostServer is dropped");
    }

    /// Run against the real engine directory to catch path issues.
    #[test]
    fn test_resolve_path_real_engine_dir() {
        // Point at the real engine directory to test actual files
        let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let engine_dir = manifest_dir.parent().unwrap().join("engine");
        if !engine_dir.exists() {
            return; // Skip when the engine directory is absent (CI)
        }

        let config = ServerConfig { engine_dir: engine_dir.clone(), data_dir: engine_dir.clone() };

        // Check the voice file
        let voice_path = engine_dir.join("defaults/voices/voice_singleblip_1.opus");
        if voice_path.exists() {
            let result = resolve_path(&config, "defaults/voices/voice_singleblip_1.opus");
            assert!(
                result.is_some(),
                "Voice file exists at {} but resolve_path returned None. engine_dir={}",
                voice_path.display(),
                engine_dir.display(),
            );
        }

        // Check the sprite file
        let sprite_path = engine_dir.join("defaults/images/chars/Apollo/1.gif");
        if sprite_path.exists() {
            let result = resolve_path(&config, "defaults/images/chars/Apollo/1.gif");
            assert!(
                result.is_some(),
                "Sprite file exists at {} but resolve_path returned None. engine_dir={}",
                sprite_path.display(),
                engine_dir.display(),
            );
        }
    }

    /// Test dual-directory routing: case/ and defaults/ come from data_dir,
    /// engine files come from engine_dir. This split matches Android.
    #[test]
    fn test_resolve_path_dual_directory_routing() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();

        // Engine files live in engine_dir
        std::fs::write(engine.path().join("player.html"), "<html>engine</html>").unwrap();
        let js_dir = engine.path().join("Javascript");
        std::fs::create_dir_all(&js_dir).unwrap();
        std::fs::write(js_dir.join("common.js"), "// js").unwrap();

        // Data files live in a separate data_dir, as on Android
        let case_dir = data.path().join("case/42/assets");
        std::fs::create_dir_all(&case_dir).unwrap();
        std::fs::write(case_dir.join("photo.png"), "img data").unwrap();
        let defaults_dir = data.path().join("defaults/images/chars");
        std::fs::create_dir_all(&defaults_dir).unwrap();
        std::fs::write(defaults_dir.join("Apollo.gif"), "gif data").unwrap();

        let config = ServerConfig {
            engine_dir: engine.path().to_path_buf(),
            data_dir: data.path().to_path_buf(),
        };

        // Engine files resolve from engine_dir
        assert!(resolve_path(&config, "player.html").is_some(), "player.html from engine_dir");
        assert!(resolve_path(&config, "Javascript/common.js").is_some(), "JS from engine_dir");

        // Data files resolve from data_dir
        assert!(resolve_path(&config, "case/42/assets/photo.png").is_some(), "case asset from data_dir");
        assert!(resolve_path(&config, "defaults/images/chars/Apollo.gif").is_some(), "default from data_dir");

        // engine_dir must not contain case/ or defaults/, which live only in data_dir
        assert!(!engine.path().join("case/42/assets/photo.png").exists());
        assert!(!engine.path().join("defaults/images/chars/Apollo.gif").exists());

        // data_dir must not contain engine files
        assert!(!data.path().join("player.html").exists());
        assert!(!data.path().join("Javascript/common.js").exists());
    }

    // =====================================================================
    // Phase 1a: regression tests with split engine_dir and data_dir
    // =====================================================================

    /// Helper that builds a ServerConfig with separate engine and data directories.
    fn test_config_split(engine: &Path, data: &Path) -> ServerConfig {
        ServerConfig {
            engine_dir: engine.to_path_buf(),
            data_dir: data.to_path_buf(),
        }
    }

    /// In split-directory mode, plugins/ resolves from data_dir, not engine_dir.
    #[test]
    fn test_resolve_path_split_plugins_from_data_dir() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let plugins_dir = data.path().join("plugins");
        std::fs::create_dir_all(&plugins_dir).unwrap();
        std::fs::write(plugins_dir.join("myplugin.js"), "// plugin").unwrap();

        let config = test_config_split(engine.path(), data.path());
        let path = resolve_path(&config, "plugins/myplugin.js");
        assert!(path.is_some(), "plugins/ must resolve from data_dir");
        assert!(path.unwrap().starts_with(data.path()), "must come from data_dir");
    }

    /// case/ assets resolve from data_dir, never engine_dir, even when engine_dir
    /// holds a file at the same relative path.
    #[test]
    fn test_resolve_path_split_case_prefers_data_dir() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();

        // Place the file in both directories
        let engine_case = engine.path().join("case/99/assets");
        std::fs::create_dir_all(&engine_case).unwrap();
        std::fs::write(engine_case.join("img.png"), "engine copy").unwrap();

        let data_case = data.path().join("case/99/assets");
        std::fs::create_dir_all(&data_case).unwrap();
        std::fs::write(data_case.join("img.png"), "data copy").unwrap();

        let config = test_config_split(engine.path(), data.path());
        let path = resolve_path(&config, "case/99/assets/img.png");
        assert!(path.is_some());
        // Resolution must come from data_dir
        assert!(
            path.as_ref().unwrap().starts_with(data.path()),
            "case/ must resolve from data_dir, got: {}",
            path.unwrap().display()
        );
    }

    /// In split mode, defaults/ resolves from data_dir.
    #[test]
    fn test_resolve_path_split_defaults_from_data_dir() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();

        let defaults_dir = data.path().join("defaults/sounds");
        std::fs::create_dir_all(&defaults_dir).unwrap();
        std::fs::write(defaults_dir.join("beep.mp3"), "audio").unwrap();

        let config = test_config_split(engine.path(), data.path());
        let path = resolve_path(&config, "defaults/sounds/beep.mp3");
        assert!(path.is_some(), "defaults/ must resolve from data_dir");
        assert!(path.unwrap().starts_with(data.path()));
    }

    /// An engine file that exists only in data_dir doesn't resolve, since engine paths check only engine_dir.
    #[test]
    fn test_resolve_path_split_engine_file_not_in_data_dir() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();

        // Place the engine file only in data_dir, which is the wrong location
        let js_dir = data.path().join("Javascript");
        std::fs::create_dir_all(&js_dir).unwrap();
        std::fs::write(js_dir.join("test.js"), "// js").unwrap();

        let config = test_config_split(engine.path(), data.path());
        let path = resolve_path(&config, "Javascript/test.js");
        assert!(path.is_none(), "Engine file in data_dir only must NOT resolve");
    }

    /// An empty path with split directories still resolves player.html from engine_dir.
    #[test]
    fn test_resolve_path_split_empty_path_serves_player() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        std::fs::write(engine.path().join("player.html"), "<html>").unwrap();

        let config = test_config_split(engine.path(), data.path());
        let path = resolve_path(&config, "");
        assert!(path.is_some());
        assert!(path.unwrap().starts_with(engine.path()));
    }

    /// Split-directory mode blocks path traversal.
    #[test]
    fn test_resolve_path_split_blocks_traversal() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let config = test_config_split(engine.path(), data.path());
        assert!(resolve_path(&config, "../etc/passwd").is_none());
        assert!(resolve_path(&config, "case/../../../etc/passwd").is_none());
    }

    /// When defaults/ isn't in data_dir, resolution falls through to engine_dir.
    #[test]
    fn test_resolve_path_split_defaults_fallthrough_to_engine() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();

        // Put the defaults file only in engine_dir (future-proof for bundled defaults)
        let defaults_dir = engine.path().join("defaults/images/backgrounds");
        std::fs::create_dir_all(&defaults_dir).unwrap();
        std::fs::write(defaults_dir.join("Court.jpg"), "img").unwrap();

        let config = test_config_split(engine.path(), data.path());
        let path = resolve_path(&config, "defaults/images/backgrounds/Court.jpg");
        assert!(path.is_some(), "defaults/ should fall through to engine_dir");
        assert!(path.unwrap().starts_with(engine.path()));
    }

    /// CSS files resolve only from engine_dir.
    #[test]
    fn test_resolve_path_split_css_from_engine() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let css_dir = engine.path().join("CSS");
        std::fs::create_dir_all(&css_dir).unwrap();
        std::fs::write(css_dir.join("style.css"), "body{}").unwrap();

        let config = test_config_split(engine.path(), data.path());
        let path = resolve_path(&config, "CSS/style.css");
        assert!(path.is_some());
        assert!(path.unwrap().starts_with(engine.path()));
    }

    /// Files under img/ resolve from engine_dir.
    #[test]
    fn test_resolve_path_split_img_from_engine() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        let img_dir = engine.path().join("img");
        std::fs::create_dir_all(&img_dir).unwrap();
        std::fs::write(img_dir.join("icon.png"), "png").unwrap();

        let config = test_config_split(engine.path(), data.path());
        let path = resolve_path(&config, "img/icon.png");
        assert!(path.is_some());
        assert!(path.unwrap().starts_with(engine.path()));
    }

    // --- mime_type: coverage for every extension ---

    #[test]
    fn test_mime_type_all_supported_extensions() {
        // Text and code extensions
        assert_eq!(mime_type(Path::new("f.html")), "text/html; charset=utf-8");
        assert_eq!(mime_type(Path::new("f.js")), "application/javascript; charset=utf-8");
        assert_eq!(mime_type(Path::new("f.css")), "text/css; charset=utf-8");
        assert_eq!(mime_type(Path::new("f.json")), "application/json; charset=utf-8");
        assert_eq!(mime_type(Path::new("f.txt")), "text/plain; charset=utf-8");
        assert_eq!(mime_type(Path::new("f.xml")), "application/xml");
        // Image extensions
        assert_eq!(mime_type(Path::new("f.png")), "image/png");
        assert_eq!(mime_type(Path::new("f.jpg")), "image/jpeg");
        assert_eq!(mime_type(Path::new("f.jpeg")), "image/jpeg");
        assert_eq!(mime_type(Path::new("f.gif")), "image/gif");
        assert_eq!(mime_type(Path::new("f.svg")), "image/svg+xml");
        assert_eq!(mime_type(Path::new("f.ico")), "image/x-icon");
        assert_eq!(mime_type(Path::new("f.webp")), "image/webp");
        assert_eq!(mime_type(Path::new("f.bmp")), "image/bmp");
        assert_eq!(mime_type(Path::new("f.avif")), "image/avif");
        // Audio extensions
        assert_eq!(mime_type(Path::new("f.mp3")), "audio/mpeg");
        assert_eq!(mime_type(Path::new("f.ogg")), "audio/ogg");
        assert_eq!(mime_type(Path::new("f.oga")), "audio/ogg");
        assert_eq!(mime_type(Path::new("f.opus")), "audio/opus");
        assert_eq!(mime_type(Path::new("f.wav")), "audio/wav");
        assert_eq!(mime_type(Path::new("f.m4a")), "audio/mp4");
        assert_eq!(mime_type(Path::new("f.aac")), "audio/mp4");
        assert_eq!(mime_type(Path::new("f.flac")), "audio/flac");
        assert_eq!(mime_type(Path::new("f.mid")), "audio/midi");
        assert_eq!(mime_type(Path::new("f.midi")), "audio/midi");
        // Video extensions
        assert_eq!(mime_type(Path::new("f.webm")), "video/webm");
        assert_eq!(mime_type(Path::new("f.mp4")), "video/mp4");
        assert_eq!(mime_type(Path::new("f.m4v")), "video/mp4");
        // Font extensions
        assert_eq!(mime_type(Path::new("f.woff")), "font/woff");
        assert_eq!(mime_type(Path::new("f.woff2")), "font/woff2");
        assert_eq!(mime_type(Path::new("f.ttf")), "font/ttf");
        assert_eq!(mime_type(Path::new("f.otf")), "font/otf");
        // Archive extensions
        assert_eq!(mime_type(Path::new("f.zip")), "application/zip");
        // Unknown or missing extensions
        assert_eq!(mime_type(Path::new("f.xyz")), "application/octet-stream");
        assert_eq!(mime_type(Path::new("no_ext")), "application/octet-stream");
    }

    /// mime_type ignores extension case, so .PNG matches .png.
    #[test]
    fn test_mime_type_case_insensitive() {
        assert_eq!(mime_type(Path::new("f.PNG")), "image/png");
        assert_eq!(mime_type(Path::new("f.MP3")), "audio/mpeg");
        assert_eq!(mime_type(Path::new("f.Html")), "text/html; charset=utf-8");
    }

    // --- url_decode edge cases ---

    /// Double-encoded %2520 decodes once to %20, not all the way to a space.
    #[test]
    fn test_url_decode_double_encoded() {
        assert_eq!(url_decode("file%2520name.txt"), "file%20name.txt");
    }

    /// Truncated percent sequence at the end of a string: %2 lacks its second hex digit.
    #[test]
    fn test_url_decode_truncated_percent() {
        // WHATWG spec: a truncated %X with one hex digit passes through unchanged.
        // Real browsers never send this; the old hand-rolled version produced a space.
        let result = url_decode("test%2");
        assert_eq!(result, "test%2");
    }

    /// An empty string decodes to an empty string.
    #[test]
    fn test_url_decode_empty() {
        assert_eq!(url_decode(""), "");
    }

    /// A lone percent sign at the very end.
    #[test]
    fn test_url_decode_percent_at_end() {
        // WHATWG spec: a bare % at the end, with no hex digits after it, passes
        // through unchanged. Real browsers never send this; the old hand-rolled
        // version produced a null byte.
        let result = url_decode("test%");
        assert_eq!(result, "test%");
    }

    // --- sanitize_path: every special character ---

    /// Every illegal Windows character is replaced with an underscore.
    #[test]
    fn test_sanitize_path_all_special_chars() {
        assert_eq!(
            sanitize_path("a:b*c?d\"e<f>g|h"),
            "a_b_c_d_e_f_g_h"
        );
    }

    /// Forward slashes stay as they are; backslashes become forward slashes.
    #[test]
    fn test_sanitize_path_normalizes_backslashes() {
        assert_eq!(
            sanitize_path("dir/sub\\file:name.txt"),
            "dir/sub/file_name.txt"
        );
    }

    // =====================================================================
    // Phase 2a: serve_file contract tests
    // =====================================================================

    /// Helper that builds a split config with fixture files for serve_file tests.
    fn setup_serve_file_dirs() -> (tempfile::TempDir, tempfile::TempDir, ServerConfig) {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();

        // Engine fixtures
        std::fs::write(engine.path().join("player.html"), "<html>player</html>").unwrap();
        let js_dir = engine.path().join("Javascript");
        std::fs::create_dir_all(&js_dir).unwrap();
        std::fs::write(js_dir.join("ace.js"), "var ace = {};").unwrap();
        let css_dir = engine.path().join("CSS");
        std::fs::create_dir_all(&css_dir).unwrap();
        std::fs::write(css_dir.join("main.css"), "body{}").unwrap();

        // Data fixtures
        let case_dir = data.path().join("case/42/assets");
        std::fs::create_dir_all(&case_dir).unwrap();
        std::fs::write(case_dir.join("photo.png"), b"PNG_DATA_HERE").unwrap();
        std::fs::write(case_dir.join("bgm.mp3"), vec![0xFFu8; 1000]).unwrap();
        std::fs::write(case_dir.join("sfx.ogg"), vec![0xAA; 500]).unwrap();

        let defaults_dir = data.path().join("defaults/sounds");
        std::fs::create_dir_all(&defaults_dir).unwrap();
        std::fs::write(defaults_dir.join("beep.wav"), vec![0xBB; 200]).unwrap();

        let config = ServerConfig {
            engine_dir: engine.path().to_path_buf(),
            data_dir: data.path().to_path_buf(),
        };

        (engine, data, config)
    }

    /// GET on an existing file returns 200 with the right Content-Type and CORS.
    #[test]
    fn test_serve_file_get_existing() {
        let (_engine, _data, config) = setup_serve_file_dirs();
        let result = serve_file(&config, "/player.html", "GET", None);
        assert_eq!(result.status, 200);
        assert_eq!(result.data, b"<html>player</html>");
        assert_eq!(result.header("Content-Type"), Some("text/html; charset=utf-8"));
        assert_eq!(result.header("Access-Control-Allow-Origin"), Some("*"));
    }

    /// GET on a missing file returns 404.
    #[test]
    fn test_serve_file_get_missing() {
        let (_engine, _data, config) = setup_serve_file_dirs();
        let result = serve_file(&config, "/nonexistent.txt", "GET", None);
        assert_eq!(result.status, 404);
    }

    /// GET strips the query string before resolving.
    #[test]
    fn test_serve_file_strips_query_string() {
        let (_engine, _data, config) = setup_serve_file_dirs();
        let result = serve_file(&config, "/player.html?trial_id=123", "GET", None);
        assert_eq!(result.status, 200);
        assert_eq!(result.data, b"<html>player</html>");
    }

    /// GET decodes URL-encoded paths correctly.
    #[test]
    fn test_serve_file_url_encoded_path() {
        let (_engine, _data, config) = setup_serve_file_dirs();
        let result = serve_file(&config, "/case/42/assets/photo.png", "GET", None);
        assert_eq!(result.status, 200);
        assert_eq!(result.data, b"PNG_DATA_HERE");
    }

    /// GET sanitizes a colon in the path to an underscore.
    #[test]
    fn test_serve_file_sanitizes_colon() {
        let (engine, _data, config) = setup_serve_file_dirs();
        // Create the file under its sanitized name
        let js_dir = engine.path().join("Javascript");
        std::fs::write(js_dir.join("game_utils.js"), "// code").unwrap();
        let result = serve_file(&config, "/Javascript/game:utils.js", "GET", None);
        assert_eq!(result.status, 200);
        assert_eq!(result.data, b"// code");
    }

    /// OPTIONS on any path returns 204 with CORS headers and an empty body.
    #[test]
    fn test_serve_file_options_preflight() {
        let (_engine, _data, config) = setup_serve_file_dirs();
        let result = serve_file(&config, "/anything", "OPTIONS", None);
        assert_eq!(result.status, 204);
        assert!(result.data.is_empty(), "OPTIONS body must be empty");
        assert_eq!(result.header("Access-Control-Allow-Origin"), Some("*"));
        assert_eq!(result.header("Access-Control-Allow-Methods"), Some("GET, OPTIONS"));
        assert!(
            result.header("Access-Control-Allow-Headers")
                .map_or(false, |v| v.contains("Range")),
            "Must allow Range header"
        );
    }

    /// Range bytes=0-99 returns 206 with Content-Range and the right slice.
    #[test]
    fn test_serve_file_range_first_100_bytes() {
        let (_engine, _data, config) = setup_serve_file_dirs();
        let result = serve_file(&config, "/case/42/assets/bgm.mp3", "GET", Some("bytes=0-99"));
        assert_eq!(result.status, 206);
        assert_eq!(result.data.len(), 100);
        assert!(result.data.iter().all(|&b| b == 0xFF));
        let cr = result.header("Content-Range").expect("must have Content-Range");
        assert!(cr.starts_with("bytes 0-99/1000"), "Content-Range: {}", cr);
    }

    /// Range bytes=50- (open end) returns 206 from offset 50 to EOF.
    #[test]
    fn test_serve_file_range_open_end() {
        let (_engine, _data, config) = setup_serve_file_dirs();
        let result = serve_file(&config, "/case/42/assets/sfx.ogg", "GET", Some("bytes=50-"));
        assert_eq!(result.status, 206);
        assert_eq!(result.data.len(), 450); // Remaining bytes: 500 - 50
        let cr = result.header("Content-Range").expect("must have Content-Range");
        assert!(cr.starts_with("bytes 50-499/500"), "Content-Range: {}", cr);
    }

    /// Range bytes=-100 (suffix) returns 206 with the last 100 bytes.
    #[test]
    fn test_serve_file_range_suffix() {
        let (_engine, _data, config) = setup_serve_file_dirs();
        let result = serve_file(&config, "/case/42/assets/bgm.mp3", "GET", Some("bytes=-100"));
        assert_eq!(result.status, 206);
        assert_eq!(result.data.len(), 100);
        let cr = result.header("Content-Range").expect("must have Content-Range");
        assert!(cr.starts_with("bytes 900-999/1000"), "Content-Range: {}", cr);
    }

    /// Range on a missing file returns 404, not 206.
    #[test]
    fn test_serve_file_range_missing_file() {
        let (_engine, _data, config) = setup_serve_file_dirs();
        let result = serve_file(&config, "/missing.mp3", "GET", Some("bytes=0-99"));
        assert_eq!(result.status, 404);
    }

    /// Invalid range with start > end returns 416 Range Not Satisfiable.
    #[test]
    fn test_serve_file_range_invalid_start_gt_end() {
        let (_engine, _data, config) = setup_serve_file_dirs();
        let result = serve_file(&config, "/case/42/assets/bgm.mp3", "GET", Some("bytes=500-100"));
        assert_eq!(result.status, 416);
        let cr = result.header("Content-Range").expect("must have Content-Range on 416");
        assert!(cr.contains("*/1000"), "Content-Range should show total size: {}", cr);
    }

    /// Invalid range with start beyond the file size returns 416.
    #[test]
    fn test_serve_file_range_beyond_size() {
        let (_engine, _data, config) = setup_serve_file_dirs();
        let result = serve_file(&config, "/case/42/assets/bgm.mp3", "GET", Some("bytes=5000-"));
        assert_eq!(result.status, 416);
    }

    /// Media files (mp3, ogg, wav) send Accept-Ranges: bytes.
    #[test]
    fn test_serve_file_accept_ranges_media() {
        let (_engine, _data, config) = setup_serve_file_dirs();
        let result = serve_file(&config, "/case/42/assets/bgm.mp3", "GET", None);
        assert_eq!(result.status, 200);
        assert_eq!(result.header("Accept-Ranges"), Some("bytes"));
    }

    /// Non-media files (html, js) omit Accept-Ranges.
    #[test]
    fn test_serve_file_no_accept_ranges_non_media() {
        let (_engine, _data, config) = setup_serve_file_dirs();
        let result = serve_file(&config, "/player.html", "GET", None);
        assert_eq!(result.status, 200);
        assert!(result.header("Accept-Ranges").is_none(),
            "Non-media files should not have Accept-Ranges");
    }

    /// Cache-Control is immutable for case/ and defaults/, and no-cache for engine paths.
    #[test]
    fn test_serve_file_cache_control() {
        let (_engine, _data, config) = setup_serve_file_dirs();

        // Engine file gets no-cache
        let result = serve_file(&config, "/player.html", "GET", None);
        assert_eq!(result.header("Cache-Control"), Some("no-cache"));

        // Case asset gets immutable
        let result = serve_file(&config, "/case/42/assets/photo.png", "GET", None);
        let cache = result.header("Cache-Control").unwrap_or("");
        assert!(cache.contains("immutable"), "case/ should be immutable, got: {}", cache);

        // Default asset gets immutable
        let result = serve_file(&config, "/defaults/sounds/beep.wav", "GET", None);
        let cache = result.header("Cache-Control").unwrap_or("");
        assert!(cache.contains("immutable"), "defaults/ should be immutable, got: {}", cache);
    }

    /// OPTIONS sends Access-Control-Expose-Headers so Range responses work.
    #[test]
    fn test_serve_file_options_expose_headers() {
        let (_engine, _data, config) = setup_serve_file_dirs();
        let result = serve_file(&config, "/any", "OPTIONS", None);
        assert!(
            result.header("Access-Control-Expose-Headers")
                .map_or(false, |v| v.contains("Content-Range")),
            "Must expose Content-Range header for JS fetch"
        );
    }

    /// The root path (/) resolves to player.html.
    #[test]
    fn test_serve_file_root_path() {
        let (_engine, _data, config) = setup_serve_file_dirs();
        let result = serve_file(&config, "/", "GET", None);
        assert_eq!(result.status, 200);
        assert_eq!(result.data, b"<html>player</html>");
    }

    // =====================================================================
    // Phase 3c: tests for serve_result_to_response conversion
    // =====================================================================

    /// Helper that reads a header from an http::Response.
    fn resp_header(resp: &tauri::http::Response<Vec<u8>>, key: &str) -> Option<String> {
        resp.headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.to_string())
    }

    /// A 200 response keeps its status, headers, and body.
    #[test]
    fn test_serve_result_to_response_200() {
        let result = ServeResult {
            status: 200,
            headers: vec![
                ("Content-Type".into(), "text/html; charset=utf-8".into()),
                ("Cache-Control".into(), "no-cache".into()),
            ],
            data: b"<html>test</html>".to_vec(),
        };
        let resp = serve_result_to_response(result);
        assert_eq!(resp.status().as_u16(), 200);
        assert_eq!(resp_header(&resp, "Content-Type").as_deref(), Some("text/html; charset=utf-8"));
        assert_eq!(resp_header(&resp, "Cache-Control").as_deref(), Some("no-cache"));
        assert_eq!(resp.body(), b"<html>test</html>");
    }

    /// A 204 OPTIONS response has an empty body and CORS headers.
    #[test]
    fn test_serve_result_to_response_204() {
        let result = ServeResult {
            status: 204,
            headers: vec![
                ("Access-Control-Allow-Origin".into(), "*".into()),
                ("Access-Control-Allow-Methods".into(), "GET, OPTIONS".into()),
            ],
            data: Vec::new(),
        };
        let resp = serve_result_to_response(result);
        assert_eq!(resp.status().as_u16(), 204);
        assert!(resp.body().is_empty());
        assert_eq!(resp_header(&resp, "Access-Control-Allow-Origin").as_deref(), Some("*"));
        assert_eq!(resp_header(&resp, "Access-Control-Allow-Methods").as_deref(), Some("GET, OPTIONS"));
    }

    /// A 206 Range response keeps the Content-Range header.
    #[test]
    fn test_serve_result_to_response_206() {
        let result = ServeResult {
            status: 206,
            headers: vec![
                ("Content-Range".into(), "bytes 0-99/1000".into()),
                ("Content-Type".into(), "audio/mpeg".into()),
            ],
            data: vec![0xFF; 100],
        };
        let resp = serve_result_to_response(result);
        assert_eq!(resp.status().as_u16(), 206);
        assert_eq!(resp_header(&resp, "Content-Range").as_deref(), Some("bytes 0-99/1000"));
        assert_eq!(resp.body().len(), 100);
    }

    /// A 404 response keeps its status and body.
    #[test]
    fn test_serve_result_to_response_404() {
        let result = ServeResult {
            status: 404,
            headers: vec![
                ("Access-Control-Allow-Origin".into(), "*".into()),
            ],
            data: b"404 Not Found".to_vec(),
        };
        let resp = serve_result_to_response(result);
        assert_eq!(resp.status().as_u16(), 404);
        assert_eq!(resp.body(), b"404 Not Found");
    }

    /// A 416 Range Not Satisfiable response keeps Content-Range with the total size.
    #[test]
    fn test_serve_result_to_response_416() {
        let result = ServeResult {
            status: 416,
            headers: vec![
                ("Content-Range".into(), "bytes */5000".into()),
            ],
            data: Vec::new(),
        };
        let resp = serve_result_to_response(result);
        assert_eq!(resp.status().as_u16(), 416);
        assert_eq!(resp_header(&resp, "Content-Range").as_deref(), Some("bytes */5000"));
        assert!(resp.body().is_empty());
    }

    // =====================================================================
    // Phase 4a: end-to-end test covering every asset path type through serve_file
    // =====================================================================

    /// Broad test using a realistic split engine_dir/data_dir layout and covering
    /// every path type the AAO engine uses.
    #[test]
    fn test_serve_file_e2e_all_asset_types() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();

        // --- Engine files (static and read-only on mobile) ---
        std::fs::write(engine.path().join("player.html"), "<html>player</html>").unwrap();
        std::fs::write(engine.path().join("bridge.js"), "var bridge = {};").unwrap();

        let js_dir = engine.path().join("Javascript");
        std::fs::create_dir_all(&js_dir).unwrap();
        std::fs::write(js_dir.join("player.js"), "// player code").unwrap();

        let css_dir = engine.path().join("CSS");
        std::fs::create_dir_all(&css_dir).unwrap();
        std::fs::write(css_dir.join("style.css"), "body{}").unwrap();

        let lang_dir = engine.path().join("Languages");
        std::fs::create_dir_all(&lang_dir).unwrap();
        std::fs::write(lang_dir.join("en.json"), r#"{"ok":"OK"}"#).unwrap();

        let img_dir = engine.path().join("img");
        std::fs::create_dir_all(&img_dir).unwrap();
        std::fs::write(img_dir.join("icon.png"), b"PNG").unwrap();

        // --- Data files (writable and created at runtime) ---
        let case_dir = data.path().join("case/69063");
        std::fs::create_dir_all(case_dir.join("assets")).unwrap();
        std::fs::write(case_dir.join("trial_data.json"), r#"{"id":69063}"#).unwrap();
        std::fs::write(case_dir.join("assets/sprite-abc123.gif"), b"GIF89a").unwrap();

        let chars_dir = data.path().join("defaults/images/chars/Apollo");
        std::fs::create_dir_all(&chars_dir).unwrap();
        std::fs::write(chars_dir.join("1.gif"), b"GIF89a").unwrap();

        let music_dir = data.path().join("defaults/music/Ace Attorney Investigations _ Miles");
        std::fs::create_dir_all(&music_dir).unwrap();
        std::fs::write(music_dir.join("song.mp3"), vec![0xFF; 500]).unwrap();

        let sounds_dir = data.path().join("defaults/sounds");
        std::fs::create_dir_all(&sounds_dir).unwrap();
        std::fs::write(sounds_dir.join("sfx.mp3"), vec![0xAA; 200]).unwrap();

        let voices_dir = data.path().join("defaults/voices");
        std::fs::create_dir_all(&voices_dir).unwrap();
        std::fs::write(voices_dir.join("voice_singleblip_1.opus"), b"OggS").unwrap();

        let plugins_dir = data.path().join("plugins");
        std::fs::create_dir_all(&plugins_dir).unwrap();
        std::fs::write(plugins_dir.join("myplugin.js"), "// plugin").unwrap();

        let config = ServerConfig {
            engine_dir: engine.path().to_path_buf(),
            data_dir: data.path().to_path_buf(),
        };

        // Check every engine path: 200 with the expected Content-Type
        let cases = vec![
            ("/player.html", 200, "text/html"),
            ("/bridge.js", 200, "application/javascript"),
            ("/Javascript/player.js", 200, "application/javascript"),
            ("/CSS/style.css", 200, "text/css"),
            ("/Languages/en.json", 200, "application/json"),
            ("/img/icon.png", 200, "image/png"),
            // Data-path requests
            ("/case/69063/trial_data.json", 200, "application/json"),
            ("/case/69063/assets/sprite-abc123.gif", 200, "image/gif"),
            ("/defaults/images/chars/Apollo/1.gif", 200, "image/gif"),
            ("/defaults/music/Ace%20Attorney%20Investigations%20_%20Miles/song.mp3", 200, "audio/mpeg"),
            ("/defaults/sounds/sfx.mp3", 200, "audio/mpeg"),
            ("/defaults/voices/voice_singleblip_1.opus", 200, "audio/opus"),
            ("/plugins/myplugin.js", 200, "application/javascript"),
            // A missing file
            ("/nonexistent.txt", 404, ""),
        ];

        for (path, expected_status, expected_mime) in &cases {
            let result = serve_file(&config, path, "GET", None);
            assert_eq!(
                result.status, *expected_status,
                "Path '{}': expected status {}, got {}",
                path, expected_status, result.status
            );
            if *expected_status == 200 {
                let ct = result.header("Content-Type").unwrap_or("");
                assert!(
                    ct.starts_with(expected_mime),
                    "Path '{}': expected Content-Type starting with '{}', got '{}'",
                    path, expected_mime, ct
                );
            }
        }

        // Range request on an audio file returns 206
        let result = serve_file(&config, "/defaults/sounds/sfx.mp3", "GET", Some("bytes=0-49"));
        assert_eq!(result.status, 206, "Range request should return 206");
        assert_eq!(result.data.len(), 50);
        assert!(result.header("Content-Range").unwrap().starts_with("bytes 0-49/200"));
        assert_eq!(result.header("Accept-Ranges"), Some("bytes"));

        // OPTIONS returns 204
        let result = serve_file(&config, "/anything", "OPTIONS", None);
        assert_eq!(result.status, 204);
        assert!(result.data.is_empty());
        assert_eq!(result.header("Access-Control-Allow-Origin"), Some("*"));
    }

    // =====================================================================
    // Tests for VFS pointer resolution
    // =====================================================================

    /// A VFS pointer resolves through resolve_path to the real file.
    #[test]
    fn test_resolve_path_vfs_pointer() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();

        // Put the real file at the talking sprite path
        let chars_dir = data.path().join("defaults/images/chars/Apollo");
        std::fs::create_dir_all(&chars_dir).unwrap();
        std::fs::write(chars_dir.join("3.gif"), b"GIF89a real sprite data").unwrap();

        // Put a VFS pointer at the still sprite path
        let still_dir = data.path().join("defaults/images/charsStill/Apollo");
        std::fs::create_dir_all(&still_dir).unwrap();
        crate::downloader::vfs::write_vfs_pointer(
            &still_dir.join("3.gif"),
            "defaults/images/chars/Apollo/3.gif",
        ).unwrap();

        let config = test_config_split(engine.path(), data.path());
        let result = resolve_path(&config, "defaults/images/charsStill/Apollo/3.gif");
        assert!(result.is_some(), "VFS pointer must resolve to the target file");
        let resolved = result.unwrap();
        assert!(resolved.ends_with("defaults/images/chars/Apollo/3.gif"),
            "Should resolve to talking sprite, got: {}", resolved.display());
    }

    /// A VFS pointer with a broken target returns None (404).
    #[test]
    fn test_resolve_path_vfs_pointer_broken() {
        let data = tempfile::tempdir().unwrap();

        // Point the VFS pointer at a nonexistent target
        let still_dir = data.path().join("defaults/images/charsStill/Apollo");
        std::fs::create_dir_all(&still_dir).unwrap();
        crate::downloader::vfs::write_vfs_pointer(
            &still_dir.join("3.gif"),
            "defaults/images/chars/Apollo/3.gif", // target doesn't exist
        ).unwrap();

        let config = test_config(data.path());
        let result = resolve_path(&config, "defaults/images/charsStill/Apollo/3.gif");
        assert!(result.is_none(), "Broken VFS pointer should return None (404)");
    }

    /// serve_file on a VFS pointer returns 200 with the target's content.
    #[test]
    fn test_serve_file_vfs_pointer() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();

        let gif_content = b"GIF89a this is Apollo talking sprite 3";

        // Real sprite file
        let chars_dir = data.path().join("defaults/images/chars/Apollo");
        std::fs::create_dir_all(&chars_dir).unwrap();
        std::fs::write(chars_dir.join("3.gif"), gif_content).unwrap();

        // Pointer file that aliases it
        let still_dir = data.path().join("defaults/images/charsStill/Apollo");
        std::fs::create_dir_all(&still_dir).unwrap();
        crate::downloader::vfs::write_vfs_pointer(
            &still_dir.join("3.gif"),
            "defaults/images/chars/Apollo/3.gif",
        ).unwrap();

        // The engine needs player.html for the root path
        std::fs::write(engine.path().join("player.html"), "<html>").unwrap();

        let config = ServerConfig {
            engine_dir: engine.path().to_path_buf(),
            data_dir: data.path().to_path_buf(),
        };

        // Request the still path (VFS pointer): expect the talking sprite's content
        let result = serve_file(&config, "/defaults/images/charsStill/Apollo/3.gif", "GET", None);
        assert_eq!(result.status, 200, "VFS pointer path should return 200");
        assert_eq!(result.data, gif_content, "Body should be the real GIF content, not pointer text");
        assert_eq!(result.header("Content-Type"), Some("image/gif"));

        // Request the real path and expect the same content
        let result2 = serve_file(&config, "/defaults/images/chars/Apollo/3.gif", "GET", None);
        assert_eq!(result2.status, 200);
        assert_eq!(result2.data, gif_content);

        // Both responses carry identical data
        assert_eq!(result.data, result2.data, "Both paths should serve the same content");
    }

    #[test]
    fn test_path_resolver_basic_resolution() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("player.html"), "<html>").unwrap();
        let js_dir = dir.path().join("Javascript");
        std::fs::create_dir_all(&js_dir).unwrap();
        std::fs::write(js_dir.join("common.js"), "// js").unwrap();

        let resolver = PathResolver::new(dir.path().to_path_buf(), dir.path().to_path_buf());

        assert!(resolver.resolve("player.html").unwrap().is_file());
        assert!(resolver.resolve("Javascript/common.js").unwrap().is_file());
        assert!(resolver.resolve("").unwrap().ends_with("player.html"));
        assert!(resolver.resolve("missing/file.js").is_none());
        assert!(resolver.resolve("../etc/passwd").is_none());
    }

    #[test]
    fn test_path_resolver_equivalence_with_resolve_path() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        std::fs::write(engine.path().join("player.html"), "<html>").unwrap();
        let assets = data.path().join("case/42/assets");
        std::fs::create_dir_all(&assets).unwrap();
        std::fs::write(assets.join("img.png"), b"PNG").unwrap();

        let config = test_config_split(engine.path(), data.path());
        let resolver = PathResolver::new(engine.path().to_path_buf(), data.path().to_path_buf());

        for rel in ["", "player.html", "case/42/assets/img.png", "missing"] {
            assert_eq!(
                resolve_path(&config, rel).map(|p| p.to_string_lossy().into_owned()),
                resolver.resolve(rel).map(|p| p.to_string_lossy().into_owned()),
                "resolver must match resolve_path for '{}'",
                rel
            );
        }
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn test_split_plugins_resolve_case_insensitively_from_data_dir() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(data.path().join("plugins")).unwrap();
        std::fs::write(data.path().join("plugins/MyPlugin.js"), "// plugin").unwrap();

        let config = test_config_split(engine.path(), data.path());
        let path = resolve_path(&config, "plugins/myplugin.js");
        assert!(path.is_some_and(|p| p.starts_with(data.path())));
    }

    #[test]
    fn test_split_engine_config_resolves_from_data_dir() {
        let engine = tempfile::tempdir().unwrap();
        let data = tempfile::tempdir().unwrap();
        std::fs::write(data.path().join("engine_config.json"), "{}").unwrap();

        let config = test_config_split(engine.path(), data.path());
        let path = resolve_path(&config, "engine_config.json");
        assert!(path.is_some_and(|p| p.starts_with(data.path())));
        assert!(resolve_path(&config, "config.json").is_none(), "launcher settings are not served");
    }
}
