/// Typed constructors for asset index paths.
/// The one place these paths get built, so format!() path strings don't spread across the codebase.

/// Engine settings mirrored out of the WebView; the engine reads it back over the asset server.
pub const ENGINE_CONFIG_FILE: &str = "engine_config.json";

/// Top-level folders that hold user data.
pub const DATA_DIRS: [&str; 3] = ["case", "defaults", "plugins"];

/// Whether an asset path is served from the data directory instead of the engine directory.
pub fn is_data_path(relative: &str) -> bool {
    relative == ENGINE_CONFIG_FILE
        || relative
            .split_once('/')
            .is_some_and(|(top, _)| DATA_DIRS.contains(&top))
}

/// Path for a case-specific asset: `case/{id}/assets/{filename}`
pub fn case_asset(case_id: u32, filename: &str) -> String {
    format!("case/{}/assets/{}", case_id, filename)
}

/// Path relative to a case: `case/{id}/{relative}` (for assets/, plugins/, etc.)
pub fn case_relative(case_id: u32, relative: &str) -> String {
    format!("case/{}/{}", case_id, relative)
}

/// Prefix covering a whole case for bulk operations: `case/{id}/`
pub fn case_prefix(case_id: u32) -> String {
    format!("case/{}/", case_id)
}

/// Path for a promoted shared asset: `defaults/shared/{hash_hex[0..4]}/{hash_hex}.{ext}`
pub fn shared_asset(content_hash: u64, ext: &str) -> String {
    let hash_hex = format!("{:016x}", content_hash);
    let subdir = &hash_hex[0..4];
    if ext.is_empty() {
        format!("defaults/shared/{}/{}", subdir, hash_hex)
    } else {
        format!("defaults/shared/{}/{}.{}", subdir, hash_hex, ext)
    }
}

/// Flat shared asset path used by the legacy optimize format: `defaults/shared/{hash_hex}.{ext}`
pub fn shared_asset_flat(content_hash: u64, ext: &str) -> String {
    format!("defaults/shared/{:016x}.{}", content_hash, ext)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_case_asset() {
        assert_eq!(case_asset(42, "sprite.gif"), "case/42/assets/sprite.gif");
        assert_eq!(case_asset(100187, "record scratch-abc.mp3"), "case/100187/assets/record scratch-abc.mp3");
    }

    #[test]
    fn test_case_relative() {
        assert_eq!(case_relative(42, "assets/sprite.gif"), "case/42/assets/sprite.gif");
        assert_eq!(case_relative(42, "plugins/manifest.json"), "case/42/plugins/manifest.json");
    }

    #[test]
    fn test_case_prefix() {
        assert_eq!(case_prefix(42), "case/42/");
        assert_eq!(case_prefix(100187), "case/100187/");
    }

    #[test]
    fn test_shared_asset() {
        let hash: u64 = 0x8f0f583ee399f9bf;
        assert_eq!(shared_asset(hash, "mp3"), "defaults/shared/8f0f/8f0f583ee399f9bf.mp3");
        assert_eq!(shared_asset(hash, ""), "defaults/shared/8f0f/8f0f583ee399f9bf");
    }

    #[test]
    fn test_shared_asset_flat() {
        let hash: u64 = 0x1234567890abcdef;
        assert_eq!(shared_asset_flat(hash, "png"), "defaults/shared/1234567890abcdef.png");
    }
}
