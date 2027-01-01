// Names at the top of a data folder that belong to the user or the running app, never to the
// engine. `build.rs` includes this file to keep them out of the embedded engine.

/// Whether an engine-relative path is runtime data or a development-only folder.
pub fn is_runtime_entry(name: &str) -> bool {
    const ENTRIES: [&str; 14] = [
        "case", "defaults", "assets", "plugins", "tests", "plugins_examples", "config.json",
        "collections.json", "saves_backup.json", "library_cache.json", "engine_config.json",
        "dedup_index.redb", ".server_port", ".engine_version",
    ];
    ENTRIES.contains(&name.split('/').next().unwrap_or(name))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn user_files_are_never_embedded_in_the_engine() {
        for name in [
            "library_cache.json", "engine_config.json", ".engine_version", "config.json",
            "case/1/manifest.json", "plugins/x.js", "dedup_index.redb",
        ] {
            assert!(is_runtime_entry(name), "{name}");
        }
        for name in ["player.html", "Javascript/plugins.js", "config/default_config.json", "bridge.js"] {
            assert!(!is_runtime_entry(name), "{name}");
        }
    }
}
