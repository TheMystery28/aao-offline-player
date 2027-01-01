use super::*;
use crate::downloader::vfs::{resolve_path, write_vfs_pointer};

fn write(root: &Path, relative: &str, text: &str) {
    let path = root.join(relative);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, text).unwrap();
}

fn read(root: &Path, relative: &str) -> String {
    fs::read_to_string(root.join(relative)).unwrap()
}

fn json(root: &Path, relative: &str) -> Value {
    serde_json::from_str(&read(root, relative)).unwrap()
}

/// A source library with a case, shared assets, a plugin and every registry.
fn library(root: &Path) {
    write(root, "case/1/manifest.json", "{\"from\":\"source\"}");
    write(root, "case/1/assets/a.png", "source-a");
    write(root, "case/2/manifest.json", "{}");
    write(root, "defaults/music/song.mp3", "song");
    write(root, "plugins/night.js", "// night");
    write(root, "plugins/manifest.json",
        r#"{"scripts":["night.js"],"plugins":{"night.js":{"scope":{"all":true},"params":{},"origin":"global"}}}"#);
    write(root, "collections.json", r#"{"collections":[{"id":"x","title":"Source X","items":[],"created_date":""}]}"#);
    write(root, "saves_backup.json", r#"{"1":{"100":"src"},"2":{"200":"two"}}"#);
    write(root, "engine_config.json", r#"{"audio":{"music":10,"voice":20}}"#);
    write(root, "config.json", r#"{"language":"fr"}"#);
    write(root, "dedup_index.redb", "index");
    write(root, "case/1/assets/b.png.part", "half");
}

fn run(source: &Path, destination: &Path, options: ImportOptions) -> ImportSummary {
    import_library(source, destination, options, &mut |_, _| {}).unwrap()
}

const COPY: ImportOptions = ImportOptions { move_files: false, take_config: true };
const MOVE: ImportOptions = ImportOptions { move_files: true, take_config: true };

#[test]
fn copy_into_an_empty_folder_brings_everything_and_leaves_the_source() {
    let (src, dst) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    library(src.path());
    let mut seen = Vec::new();
    let summary = import_library(src.path(), dst.path(), COPY, &mut |d, t| seen.push((d, t))).unwrap();

    assert_eq!(summary, ImportSummary { imported: 5, kept: 0 });
    assert_eq!(seen.last(), Some(&(5, 5)));
    assert_eq!(read(dst.path(), "case/1/assets/a.png"), "source-a");
    assert_eq!(read(dst.path(), "plugins/night.js"), "// night");
    assert_eq!(json(dst.path(), "saves_backup.json")["2"]["200"], "two");
    assert_eq!(json(dst.path(), "config.json")["language"], "fr");
    assert_eq!(json(dst.path(), "plugins/manifest.json")["scripts"][0], "night.js");
    assert!(!dst.path().join("dedup_index.redb").exists());
    assert!(!dst.path().join("case/1/assets/b.png.part").exists());
    assert_eq!(read(src.path(), "case/1/assets/a.png"), "source-a");
    assert!(src.path().join("collections.json").exists());
}

#[test]
fn nothing_already_in_the_destination_is_replaced() {
    let (src, dst) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    library(src.path());
    write(dst.path(), "case/1/manifest.json", "{\"from\":\"current\"}");
    write(dst.path(), "collections.json", r#"{"collections":[{"id":"x","title":"Current X","items":[],"created_date":""},{"id":"y","title":"Y","items":[],"created_date":""}]}"#);
    write(dst.path(), "saves_backup.json", r#"{"1":{"100":"current","101":"mine"}}"#);
    write(dst.path(), "engine_config.json", r#"{"audio":{"music":90}}"#);
    write(dst.path(), "config.json", r#"{"language":"en"}"#);

    let summary = run(src.path(), dst.path(), ImportOptions::default());

    assert_eq!(summary.kept, 1);
    assert_eq!(json(dst.path(), "case/1/manifest.json")["from"], "current");
    let collections = json(dst.path(), "collections.json");
    assert_eq!(collections["collections"].as_array().unwrap().len(), 2);
    assert_eq!(collections["collections"][0]["title"], "Current X");
    let saves = json(dst.path(), "saves_backup.json");
    assert_eq!(saves["1"]["100"], "current");
    assert_eq!(saves["1"]["101"], "mine");
    assert_eq!(saves["2"]["200"], "two");
    let engine = json(dst.path(), "engine_config.json");
    assert_eq!(engine["audio"]["music"], 90);
    assert_eq!(engine["audio"]["voice"], 20);
    assert_eq!(json(dst.path(), "config.json")["language"], "en");
}

#[test]
fn move_empties_the_source_of_what_the_destination_took() {
    let (src, dst) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    library(src.path());
    write(dst.path(), "case/1/manifest.json", "{}");

    run(src.path(), dst.path(), MOVE);

    assert_eq!(read(dst.path(), "case/1/assets/a.png"), "source-a");
    assert!(!src.path().join("case/2").exists());
    assert!(!src.path().join("collections.json").exists());
    assert!(!src.path().join("saves_backup.json").exists());
    // The file the destination already had stays where it was.
    assert!(src.path().join("case/1/manifest.json").exists());
}

#[cfg(target_os = "linux")]
#[test]
fn move_across_filesystems_copies_then_deletes() {
    use std::os::unix::fs::MetadataExt;
    let src = tempfile::tempdir_in("/dev/shm").unwrap();
    let dst = tempfile::tempdir().unwrap();
    assert_ne!(
        fs::metadata(src.path()).unwrap().dev(),
        fs::metadata(dst.path()).unwrap().dev(),
        "this test needs /dev/shm on another filesystem than the temp folder"
    );
    library(src.path());

    run(src.path(), dst.path(), MOVE);

    assert_eq!(read(dst.path(), "case/1/assets/a.png"), "source-a");
    assert!(!src.path().join("case").exists());
}

#[test]
fn running_again_after_an_interruption_completes_the_library() {
    let (src, dst) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    library(src.path());
    write(dst.path(), "case/1/manifest.json", "{\"from\":\"source\"}");
    write(dst.path(), "case/1/assets/a.png.part", "torn");

    run(src.path(), dst.path(), COPY);
    let again = run(src.path(), dst.path(), COPY);

    assert_eq!(again.imported, 0);
    assert_eq!(read(dst.path(), "case/1/assets/a.png"), "source-a");
    assert_eq!(json(dst.path(), "collections.json")["collections"].as_array().unwrap().len(), 1);
    assert_eq!(json(dst.path(), "plugins/manifest.json")["scripts"].as_array().unwrap().len(), 1);
}

#[test]
fn aliases_still_resolve_after_the_import() {
    let (src, dst) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    write(src.path(), "case/1/manifest.json", "{}");
    write(src.path(), "defaults/shared/abcd/abcd.png", "shared");
    fs::create_dir_all(src.path().join("case/1/assets")).unwrap();
    write_vfs_pointer(&src.path().join("case/1/assets/s.png"), "defaults/shared/abcd/abcd.png").unwrap();

    run(src.path(), dst.path(), MOVE);

    let resolved = resolve_path(&dst.path().join("case/1/assets/s.png"), dst.path(), dst.path());
    assert_eq!(fs::read_to_string(resolved).unwrap(), "shared");
}

#[test]
fn an_old_format_plugin_manifest_is_merged_without_rewriting_the_source() {
    let (src, dst) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    let old = r#"{"scripts":["a.js"],"disabled":["a.js"]}"#;
    write(src.path(), "plugins/a.js", "// a");
    write(src.path(), "plugins/manifest.json", old);

    run(src.path(), dst.path(), COPY);

    assert_eq!(json(dst.path(), "plugins/manifest.json")["plugins"]["a.js"]["scope"]["all"], false);
    assert_eq!(read(src.path(), "plugins/manifest.json"), old);
}

#[test]
fn overlapping_folders_are_refused_before_anything_moves() {
    let root = tempfile::tempdir().unwrap();
    library(root.path());
    for (source, destination) in [
        (root.path().to_path_buf(), root.path().to_path_buf()),
        (root.path().to_path_buf(), root.path().join("case/new")),
        (root.path().join("case"), root.path().to_path_buf()),
    ] {
        assert!(import_library(&source, &destination, MOVE, &mut |_, _| {}).is_err());
    }
    assert!(root.path().join("case/2/manifest.json").exists());
}

#[cfg(unix)]
#[test]
fn links_are_not_followed_out_of_the_source() {
    let (src, dst, outside) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    library(src.path());
    write(outside.path(), "secret.txt", "secret");
    std::os::unix::fs::symlink(outside.path(), src.path().join("case/linked")).unwrap();

    run(src.path(), dst.path(), MOVE);

    assert!(!dst.path().join("case/linked").exists());
    assert_eq!(read(outside.path(), "secret.txt"), "secret");
}

#[test]
fn a_damaged_destination_registry_is_not_overwritten() {
    let (src, dst) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
    library(src.path());
    write(dst.path(), "saves_backup.json", "{broken");
    assert!(import_library(src.path(), dst.path(), MOVE, &mut |_, _| {}).is_err());
    assert_eq!(read(dst.path(), "saves_backup.json"), "{broken");
    assert!(src.path().join("saves_backup.json").exists());
}

#[test]
fn a_picked_folder_may_be_the_app_folder_or_the_data_folder() {
    let root = tempfile::tempdir().unwrap();
    library(&root.path().join("app/engine"));
    library(&root.path().join("usb/aao-data"));
    let app = root.path().join("app");
    assert_eq!(library_root(&app), Some(app.join("engine")));
    assert_eq!(library_root(&app.join("engine")), Some(app.join("engine")));
    assert_eq!(library_root(&root.path().join("usb")), Some(root.path().join("usb/aao-data")));
    assert_eq!(library_root(root.path()), None);
}
