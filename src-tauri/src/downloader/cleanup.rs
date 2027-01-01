//! Cleaning up after crashes: downloads stream to `{path}.part` and rename on
//! success, so a hard crash can strand `.part` files. This pass removes them
//! at startup so they're never indexed as assets or counted in storage.

use std::fs;
use std::path::Path;

/// Remove every `*.part` file under the user data folders.
/// Returns how many files were removed.
pub fn remove_part_files(data_dir: &Path) -> usize {
    let mut removed = 0;
    for base in crate::downloader::asset_paths::DATA_DIRS {
        let dir = data_dir.join(base);
        removed += walk_and_remove_parts(&dir);
    }
    removed
}

fn walk_and_remove_parts(dir: &Path) -> usize {
    let Ok(entries) = fs::read_dir(dir) else { return 0 };
    let mut removed = 0;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            removed += walk_and_remove_parts(&path);
        } else if path.is_file() {
            if path.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.ends_with(".part"))
            {
                if fs::remove_file(&path).is_ok() {
                    removed += 1;
                }
            }
        }
    }
    removed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removes_leftovers_under_plugins() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("plugins/assets")).unwrap();
        fs::write(dir.path().join("plugins/assets/a.png.part"), "half").unwrap();
        assert_eq!(remove_part_files(dir.path()), 1);
    }
}
