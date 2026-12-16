use std::collections::HashSet;

use super::super::{AssetRef, AAONLINE_BASE};

/// Canonical path normalization: NFC Unicode, forward slashes, `.`/`..` resolution,
/// and Windows-illegal character replacement. Hands off to `paths::normalize_path`.
pub use super::super::paths::normalize_path as sanitize_path;

/// Offline cfg paths; these must match the cfg in engine/bridge.js.
pub(super) struct LocalPaths;
impl LocalPaths {
    pub(super) fn icon() -> &'static str { "defaults/images/chars/" }
    pub(super) fn talking() -> &'static str { "defaults/images/chars/" }
    pub(super) fn still() -> &'static str { "defaults/images/charsStill/" }
    pub(super) fn startup() -> &'static str { "defaults/images/charsStartup/" }
    pub(super) fn evidence() -> &'static str { "defaults/images/evidence/" }
    pub(super) fn bg() -> &'static str { "defaults/images/backgrounds/" }
    pub(super) fn defaultplaces_bg() -> &'static str { "defaults/images/defaultplaces/backgrounds/" }
    pub(super) fn defaultplaces_fg() -> &'static str { "defaults/images/defaultplaces/foreground_objects/" }
    pub(super) fn popups() -> &'static str { "defaults/images/popups/" }
    pub(super) fn locks() -> &'static str { "defaults/images/psycheLocks/" }
    pub(super) fn music() -> &'static str { "defaults/music/" }
    pub(super) fn sounds() -> &'static str { "defaults/sounds/" }
    pub(super) fn voices() -> &'static str { "defaults/voices/" }
}

pub(super) fn build_url(path: &str) -> String {
    // Use url::Url::join so paths join and percent-encode correctly
    match url::Url::parse(AAONLINE_BASE) {
        Ok(base) => {
            // Make sure the base ends in a slash so joining works
            let base_str = if base.as_str().ends_with('/') {
                base.to_string()
            } else {
                format!("{}/", base)
            };
            match url::Url::parse(&base_str).and_then(|b| b.join(path)) {
                Ok(u) => u.to_string(),
                Err(_) => format!("{}/{}", AAONLINE_BASE, path),
            }
        }
        Err(_) => format!("{}/{}", AAONLINE_BASE, path),
    }
}

/// Add an asset, with a `local_path` for internal assets or an empty one for external assets.
pub(super) fn add_asset(
    assets: &mut Vec<AssetRef>,
    seen: &mut HashSet<String>,
    url: String,
    asset_type: &str,
    is_default: bool,
    local_path: String,
) {
    if url.is_empty() {
        return;
    }
    if seen.contains(&url) {
        // Upgrade: when the existing entry is external (empty local_path) and this one has
        // a default path, update the existing entry so the file lands in the default location.
        // The same URL means the same bytes, so the default path avoids a duplicate file.
        if !local_path.is_empty() {
            if let Some(existing) = assets.iter_mut().find(|a| a.url == url && a.local_path.is_empty()) {
                existing.local_path = local_path;
                existing.is_default = is_default;
            }
        }
        return;
    }
    seen.insert(url.clone());
    assets.push(AssetRef {
        url,
        asset_type: asset_type.to_string(),
        is_default,
        local_path,
    });
}

/// Add an internal asset from AAO's library.
/// `server_dir` is the AAO server path used to build the download URL.
/// `local_dir` is the offline bridge.js cfg path used for the local save path.
pub(super) fn add_internal(
    assets: &mut Vec<AssetRef>,
    seen: &mut HashSet<String>,
    server_dir: &str,
    local_dir: &str,
    name: &str,
    default_ext: &str,
    asset_type: &str,
    is_default: bool,
) {
    if name.is_empty() || name.contains("..") {
        return;
    }
    let has_ext = name.contains('.');
    let filename = if has_ext {
        name.to_string()
    } else {
        format!("{}.{}", name, default_ext)
    };
    let url = build_url(&format!("{}{}", server_dir, filename));
    let local_path = sanitize_path(&format!("{}{}", local_dir, filename));
    if local_path.starts_with("..") {
        return; // Normalization produced a path that escapes the sandbox
    }
    add_asset(assets, seen, url, asset_type, is_default, local_path);
}

/// Add an external asset given a full URL or a relative path.
/// External assets carry no local_path, so they get hashed filenames.
pub(super) fn add_external(
    assets: &mut Vec<AssetRef>,
    seen: &mut HashSet<String>,
    url_or_path: &str,
    asset_type: &str,
) {
    if url_or_path.is_empty() || url_or_path.contains("..") {
        return;
    }
    let full_url = if url_or_path.starts_with("http://") || url_or_path.starts_with("https://") {
        url_or_path.to_string()
    } else {
        build_url(url_or_path)
    };
    add_asset(assets, seen, full_url, asset_type, false, String::new());
}

pub(super) fn is_external(val: &serde_json::Value) -> bool {
    val.as_bool()
        .or_else(|| val.as_i64().map(|n| n != 0))
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Regression guard: the offline cfg in engine/bridge.js has to stay in
    /// lockstep with LocalPaths on the Rust side. If this test fails, update BOTH
    /// sides, never just the test.
    #[test]
    fn test_bridge_js_cfg_matches_local_paths() {
        let manifest_dir = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"));
        let bridge = manifest_dir.parent().unwrap().join("engine").join("bridge.js");
        if !bridge.exists() {
            return; // Skip when the engine dir is missing (CI)
        }
        let text = std::fs::read_to_string(&bridge).unwrap();
        let cfg = crate::downloader::case_fetcher::parse_bridge_js_response(&text)
            .expect("bridge.js must contain a parseable `var cfg = {...}`");

        assert_eq!(cfg.picture_dir, "defaults/images/");
        assert_eq!(cfg.icon_subdir, "chars/");
        assert_eq!(cfg.talking_subdir, "chars/");
        assert_eq!(cfg.still_subdir, "charsStill/");
        assert_eq!(cfg.startup_subdir, "charsStartup/");
        assert_eq!(cfg.evidence_subdir, "evidence/");
        assert_eq!(cfg.bg_subdir, "backgrounds/");
        assert_eq!(cfg.defaultplaces_subdir, "defaultplaces/");
        assert_eq!(cfg.popups_subdir, "popups/");
        assert_eq!(cfg.locks_subdir, "psycheLocks/");
        assert_eq!(cfg.music_dir, "defaults/music/");
        assert_eq!(cfg.sounds_dir, "defaults/sounds/");
        assert_eq!(cfg.voices_dir, "defaults/voices/");

        assert_eq!(
            format!("{}{}", cfg.picture_dir, cfg.icon_subdir),
            LocalPaths::icon(),
            "icon dir drift"
        );
        assert_eq!(
            format!("{}{}", cfg.picture_dir, cfg.still_subdir),
            LocalPaths::still(),
            "still dir drift"
        );
        assert_eq!(
            format!("{}{}", cfg.picture_dir, cfg.bg_subdir),
            LocalPaths::bg(),
            "background dir drift"
        );
        assert_eq!(cfg.music_dir, LocalPaths::music());
        assert_eq!(cfg.sounds_dir, LocalPaths::sounds());
        assert_eq!(cfg.voices_dir, LocalPaths::voices());
    }
}
