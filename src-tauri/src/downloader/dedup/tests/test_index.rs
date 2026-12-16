use super::*;

#[test]
fn test_dedup_index_scan_register_and_find() {
    let dir = tempfile::tempdir().unwrap();

    // Put a known file under defaults/
    let defaults_dir = dir.path().join("defaults").join("images");
    fs::create_dir_all(&defaults_dir).unwrap();
    fs::write(defaults_dir.join("sprite.gif"), b"sprite content").unwrap();

    // Open the index and run a scan
    let index = DedupIndex::open(dir.path()).unwrap();
    let count = index.scan_and_register(dir.path(), "defaults").unwrap();
    assert_eq!(count, 1, "Should register 1 file");

    // Look up the hash of the same content
    let hash = xxh3_64(b"sprite content");
    let result = index.find_by_hash(hash, None);
    assert!(result.is_some(), "Should find duplicate");
    assert!(
        result.unwrap().contains("sprite.gif"),
        "Should return the defaults path"
    );

    // Different content gives no match
    let diff_hash = xxh3_64(b"different content here");
    let result = index.find_by_hash(diff_hash, None);
    assert!(result.is_none(), "Different content should not match");
}

#[test]
fn test_dedup_index_register_and_find() {
    let dir = tempfile::tempdir().unwrap();
    let index = DedupIndex::open(dir.path()).unwrap();

    let content = b"test content";
    let hash = xxh3_64(content);
    index.register("defaults/images/test.gif", 12, hash).unwrap();

    // Look up by hash
    let result = index.find_by_hash(hash, None);
    assert!(result.is_some(), "Should find registered duplicate");
    assert_eq!(result.unwrap(), "defaults/images/test.gif");

    // Different content gives no match
    let diff_hash = xxh3_64(b"other content!");
    let result = index.find_by_hash(diff_hash, None);
    assert!(result.is_none(), "Different content should not match");
}

#[test]
fn test_dedup_index_unregister() {
    let dir = tempfile::tempdir().unwrap();
    let index = DedupIndex::open(dir.path()).unwrap();

    let content = b"removable";
    let hash = xxh3_64(content);
    index.register("defaults/sounds/test.mp3", 9, hash).unwrap();

    // Check that it can be found
    assert!(index.find_by_hash(hash, None).is_some());

    // Remove it from the index
    index.unregister("defaults/sounds/test.mp3").unwrap();

    // It shouldn't be findable anymore
    assert!(index.find_by_hash(hash, None).is_none());
}

#[test]
fn test_dedup_index_persistence() {
    let dir = tempfile::tempdir().unwrap();
    let content = b"persistent data";
    let hash = xxh3_64(content);

    // Register through one instance
    {
        let index = DedupIndex::open(dir.path()).unwrap();
        index.register("defaults/music/song.mp3", 15, hash).unwrap();
    }

    // Reopen from the same path; the entries should still be there
    {
        let index = DedupIndex::open(dir.path()).unwrap();
        let result = index.find_by_hash(hash, None);
        assert!(result.is_some(), "Entries should persist across open/close");
        assert_eq!(result.unwrap(), "defaults/music/song.mp3");
    }
}

#[test]
fn test_dedup_index_populated_after_dedup() {
    let dir = tempfile::tempdir().unwrap();
    let data_dir = dir.path();

    // Put a file under defaults/
    let defaults_dir = data_dir.join("defaults").join("images");
    fs::create_dir_all(&defaults_dir).unwrap();
    fs::write(defaults_dir.join("sprite.gif"), b"sprite data").unwrap();

    // Create a case with assets/ (no overlap; just enough to trigger scan_and_register)
    let case_dir = data_dir.join("case").join("42");
    let assets_dir = case_dir.join("assets");
    fs::create_dir_all(&assets_dir).unwrap();
    fs::write(assets_dir.join("unique.gif"), b"unique data").unwrap();

    let mut asset_map = HashMap::new();
    asset_map.insert("http://example.com/unique.gif".into(), "assets/unique.gif".into());
    let manifest = CaseManifest {
        case_id: 42,
        title: "Test".into(), author: "A".into(), language: "en".into(),
        download_date: "2025-01-01".into(), format: "v6".into(),
        sequence: None,
        assets: AssetSummary {
            case_specific: 1, shared_defaults: 0,
            total_downloaded: 1, total_size_bytes: 11,
        },
        asset_map,
        failed_assets: vec![], has_plugins: false, has_case_config: false,
    };
    write_manifest(&manifest, &case_dir).unwrap();

    // Run dedup, which calls scan_and_register inside
    let _ = dedup_case_assets(42, data_dir, None).unwrap();

    // Open a FRESH index and check that the defaults/ file got registered
    let fresh_index = DedupIndex::open(data_dir).unwrap();
    let hash = xxh3_64(b"sprite data");
    let result = fresh_index.find_by_hash(hash, None);
    assert!(result.is_some(), "Index should contain the defaults/ file after dedup ran");
    assert!(
        result.unwrap().contains("sprite.gif"),
        "Should find the defaults/images/sprite.gif entry"
    );
}

#[test]
fn test_scan_and_register_cases() {
    let dir = tempfile::tempdir().unwrap();
    let data_dir = dir.path();

    // Create some case asset files
    let a_dir = data_dir.join("case").join("10").join("assets");
    fs::create_dir_all(&a_dir).unwrap();
    fs::write(a_dir.join("a.gif"), b"content a").unwrap();

    let b_dir = data_dir.join("case").join("20").join("assets");
    fs::create_dir_all(&b_dir).unwrap();
    fs::write(b_dir.join("b.gif"), b"content b").unwrap();

    let index = DedupIndex::open(data_dir).unwrap();
    let count = index.scan_and_register_cases(data_dir).unwrap();
    assert_eq!(count, 2, "Should register 2 case asset files");

    // Check idempotence
    let count2 = index.scan_and_register_cases(data_dir).unwrap();
    assert_eq!(count2, 0, "Second scan should register 0 (already indexed)");

    // Check that it's findable by hash
    let hash_a = xxh3_64(b"content a");
    let result = index.find_by_hash(hash_a, None);
    assert!(result.is_some(), "Should find case asset duplicate");
    assert!(result.unwrap().contains("case/10/assets/a.gif"));
}

#[test]
fn test_unregister_prefix() {
    let dir = tempfile::tempdir().unwrap();
    let index = DedupIndex::open(dir.path()).unwrap();

    let h1 = xxh3_64(b"data1");
    let h2 = xxh3_64(b"data2");
    let h3 = xxh3_64(b"data3");
    index.register("case/99/assets/a.gif", 5, h1).unwrap();
    index.register("case/99/assets/b.gif", 5, h2).unwrap();
    index.register("case/100/assets/c.gif", 5, h3).unwrap();

    // Unregister the case/99/ prefix
    let removed = index.unregister_prefix("case/99/").unwrap();
    assert_eq!(removed, 2, "Should remove 2 entries under case/99/");

    // Check that case/99/ entries are gone
    assert!(index.find_by_hash(h1, None).is_none(), "case/99 entries should be gone");

    // Check that case/100/ entries are still there
    let result = index.find_by_hash(h3, None);
    assert!(result.is_some(), "case/100 entries should still exist");
    assert!(result.unwrap().contains("case/100/"));
}

#[test]
fn test_register_case_asset_and_find() {
    let dir = tempfile::tempdir().unwrap();
    let index = DedupIndex::open(dir.path()).unwrap();

    let content = b"case sprite data";
    let hash = xxh3_64(content);
    index.register("case/99/assets/sprite.gif", 16, hash).unwrap();

    // A matching hash
    let result = index.find_by_hash(hash, None);
    assert!(result.is_some());
    assert_eq!(result.unwrap(), "case/99/assets/sprite.gif");

    // A non-matching hash
    let diff_hash = xxh3_64(b"different data!!");
    assert!(index.find_by_hash(diff_hash, None).is_none());
}

#[test]
fn test_dedup_index_corrupt_db_recovery() {
    let dir = tempfile::tempdir().unwrap();
    let db_path = dir.path().join("dedup_index.redb");

    // Put garbage in the db file
    fs::write(&db_path, b"this is not a valid redb file").unwrap();

    // open() should recover by deleting the file and recreating it
    let index = DedupIndex::open(dir.path());
    assert!(index.is_ok(), "Should recover from corrupt db");

    // It should work normally after recovery
    let index = index.unwrap();
    let content = b"test";
    let hash = xxh3_64(content);
    index.register("defaults/test.gif", 4, hash).unwrap();
    assert!(index.find_by_hash(hash, None).is_some());
}

#[test]
fn test_dedup_stale_index_entry_file_deleted() {
    let dir = tempfile::tempdir().unwrap();
    let data_dir = dir.path();

    // Put a file under defaults/ and index it
    let defaults_dir = data_dir.join("defaults");
    fs::create_dir_all(&defaults_dir).unwrap();
    let file_path = defaults_dir.join("sprite.gif");
    fs::write(&file_path, b"sprite data").unwrap();

    let index = DedupIndex::open(data_dir).unwrap();
    index.scan_and_register(data_dir, "defaults").unwrap();

    // Delete the file from disk, leaving a stale index entry
    fs::remove_file(&file_path).unwrap();

    // dedup_case_assets should cope with this gracefully:
    // find_by_hash returns the path, but check_and_promote and dedup_case_assets check the disk
    let case_dir = data_dir.join("case").join("5");
    let assets_dir = case_dir.join("assets");
    fs::create_dir_all(&assets_dir).unwrap();
    fs::write(assets_dir.join("sprite-x.gif"), b"sprite data").unwrap();

    let mut asset_map = HashMap::new();
    asset_map.insert("http://x.com/s.gif".into(), "assets/sprite-x.gif".into());
    let manifest = CaseManifest {
        case_id: 5,
        title: "Test".into(), author: "A".into(), language: "en".into(),
        download_date: "2025-01-01".into(), format: "v6".into(), sequence: None,
        assets: AssetSummary {
            case_specific: 1, shared_defaults: 0, total_downloaded: 1, total_size_bytes: 11,
        },
        asset_map, failed_assets: vec![], has_plugins: false, has_case_config: false,
    };
    write_manifest(&manifest, &case_dir).unwrap();

    // Nothing should dedup because the default file isn't on disk
    drop(index);
    let (count, _) = dedup_case_assets(5, data_dir, None).unwrap();
    assert_eq!(count, 0, "Should not dedup against stale index entry (file missing on disk)");
    assert!(assets_dir.join("sprite-x.gif").exists(), "Case file should still exist");
}

#[test]
fn test_dedup_index_scan_skips_existing() {
    let dir = tempfile::tempdir().unwrap();

    // Put a file in defaults/
    let defaults_dir = dir.path().join("defaults");
    fs::create_dir_all(&defaults_dir).unwrap();
    fs::write(defaults_dir.join("file.gif"), b"content").unwrap();

    let index = DedupIndex::open(dir.path()).unwrap();

    // The first scan registers 1 file
    let count1 = index.scan_and_register(dir.path(), "defaults").unwrap();
    assert_eq!(count1, 1);

    // The second scan skips it (already in the db)
    let count2 = index.scan_and_register(dir.path(), "defaults").unwrap();
    assert_eq!(count2, 0, "Should not re-register existing files");
}

#[test]
fn test_unregister_prefix_no_matches() {
    let dir = tempfile::tempdir().unwrap();
    let index = DedupIndex::open(dir.path()).unwrap();

    let content = b"data";
    let hash = xxh3_64(content);
    index.register("defaults/test.gif", 4, hash).unwrap();

    // Unregister a prefix that isn't there
    let removed = index.unregister_prefix("case/999/").unwrap();
    assert_eq!(removed, 0, "No entries to remove");

    // The original entry should still be there
    assert!(index.find_by_hash(hash, None).is_some());
}

#[test]
fn test_query_case_assets_empty_index() {
    let dir = tempfile::tempdir().unwrap();
    let index = DedupIndex::open(dir.path()).unwrap();
    let assets = index.query_case_assets().unwrap();
    assert!(assets.is_empty(), "Empty index should return empty vec");
}

#[test]
fn test_query_case_assets_ignores_defaults() {
    let dir = tempfile::tempdir().unwrap();
    let index = DedupIndex::open(dir.path()).unwrap();

    let h1 = xxh3_64(b"default");
    let h2 = xxh3_64(b"case");
    index.register("defaults/images/sprite.gif", 7, h1).unwrap();
    index.register("case/1/assets/custom.gif", 4, h2).unwrap();

    let assets = index.query_case_assets().unwrap();
    assert_eq!(assets.len(), 1, "Should only return case assets, not defaults");
    assert_eq!(assets[0].0, 1); // Case ID
    assert_eq!(assets[0].1, "custom.gif"); // Filename
}

#[test]
fn test_register_normalizes_path() {
    let dir = tempfile::tempdir().unwrap();
    let index = DedupIndex::open(dir.path()).unwrap();

    // Register with backslashes; the key should normalize to forward slashes
    let content = b"test content for normalization";
    let hash = xxh3_64(content);
    index.register("defaults\\music\\song.mp3", content.len() as u64, hash).unwrap();

    // find_by_hash should find it, since register normalized the backslashes to slashes
    let result = index.find_by_hash(hash, None);
    assert!(result.is_some(), "Should find match despite backslash in register path");
    let found = result.unwrap();
    assert_eq!(found, "defaults/music/song.mp3", "Key should be forward-slashed");
}

#[test]
fn test_dedup_case_assets_no_trial_data() {
    let dir = tempfile::tempdir().unwrap();
    let data_dir = dir.path();

    // Put a known file under defaults/
    let defaults_dir = data_dir.join("defaults").join("images");
    fs::create_dir_all(&defaults_dir).unwrap();
    fs::write(defaults_dir.join("sprite.gif"), b"match content").unwrap();

    // Create a case with a manifest and assets but NO trial_data.json
    let case_dir = data_dir.join("case").join("33");
    let assets_dir = case_dir.join("assets");
    fs::create_dir_all(&assets_dir).unwrap();
    fs::write(assets_dir.join("sprite-abc.gif"), b"match content").unwrap();

    let mut asset_map = HashMap::new();
    asset_map.insert("http://x.com/s.gif".into(), "assets/sprite-abc.gif".into());
    let manifest = CaseManifest {
        case_id: 33,
        title: "No Trial Data".into(), author: "A".into(), language: "en".into(),
        download_date: "2025-01-01".into(), format: "v6".into(), sequence: None,
        assets: AssetSummary {
            case_specific: 1, shared_defaults: 0, total_downloaded: 1, total_size_bytes: 13,
        },
        asset_map, failed_assets: vec![], has_plugins: false, has_case_config: false,
    };
    write_manifest(&manifest, &case_dir).unwrap();
    // Deliberately no trial_data.json

    let (count, bytes) = dedup_case_assets(33, data_dir, None).unwrap();
    assert_eq!(count, 1, "Should dedup even without trial_data.json");
    assert_eq!(bytes, 13);
    assert!(!assets_dir.join("sprite-abc.gif").exists());

    // Check that the manifest got updated
    let updated = read_manifest(&case_dir).unwrap();
    assert!(updated.asset_map["http://x.com/s.gif"].starts_with("defaults/"));
}

#[test]
fn test_unregister_nonexistent_path_succeeds() {
    let dir = tempfile::tempdir().unwrap();
    let index = DedupIndex::open(dir.path()).unwrap();
    // Unregistering a path that was never registered succeeds as a no-op
    let result = index.unregister("does/not/exist.gif");
    assert!(result.is_ok(), "Unregister of nonexistent path should be Ok");
}

#[test]
fn test_scan_and_register_returns_zero_for_nonexistent_dir() {
    let dir = tempfile::tempdir().unwrap();
    let index = DedupIndex::open(dir.path()).unwrap();
    let count = index.scan_and_register(dir.path(), "nonexistent").unwrap();
    assert_eq!(count, 0, "Nonexistent dir should return 0");
}

#[test]
fn test_register_batch_empty_slice_succeeds() {
    let dir = tempfile::tempdir().unwrap();
    let index = DedupIndex::open(dir.path()).unwrap();
    let result = index.register_batch(&[]);
    assert!(result.is_ok(), "Empty batch should succeed");
}

#[test]
fn test_open_recovers_corrupt_db() {
    let dir = tempfile::tempdir().unwrap();
    std::fs::write(dir.path().join("dedup_index.redb"), "not a redb file").unwrap();
    let index = DedupIndex::open(dir.path()).unwrap();
    index.register("defaults/sounds/beep.mp3", 10, 0xAB).unwrap();
    assert_eq!(
        index.find_by_hash(0xAB, None).as_deref(),
        Some("defaults/sounds/beep.mp3")
    );
}

#[test]
fn test_second_open_fails_without_deleting_live_db() {
    let dir = tempfile::tempdir().unwrap();
    let index = DedupIndex::open(dir.path()).unwrap();
    index.register("defaults/images/chars/Apollo/1.gif", 100, 0xDEAD).unwrap();

    let second = DedupIndex::open(dir.path());
    assert!(
        second.is_err(),
        "second in-process open must fail with DatabaseAlreadyOpen"
    );

    // The live db must keep working after the second open failed
    assert_eq!(
        index.find_by_hash(0xDEAD, None).as_deref(),
        Some("defaults/images/chars/Apollo/1.gif")
    );
}

use std::sync::Arc;

#[test]
fn test_shared_index_reused_across_passes() {
    let dir = tempfile::tempdir().unwrap();
    let shared = Arc::new(DedupIndex::open(dir.path()).unwrap());

    shared.register("defaults/sounds/beep.mp3", 200, 0x1111).unwrap();
    assert_eq!(
        shared.find_by_hash(0x1111, None).as_deref(),
        Some("defaults/sounds/beep.mp3")
    );

    // A second pass through the SAME instance needs no reopen and raises no error
    shared.register("case/42/assets/photo.png", 400, 0x2222).unwrap();
    assert_eq!(
        shared.find_by_hash(0x2222, None).as_deref(),
        Some("case/42/assets/photo.png")
    );

    // Reopening while the shared instance is alive has to fail (single-instance contract)
    assert!(DedupIndex::open(dir.path()).is_err());
}

#[test]
fn test_scan_and_register_cases_skips_part_files() {
    let dir = tempfile::tempdir().unwrap();
    let case_dir = dir.path().join("case/5/assets");
    std::fs::create_dir_all(&case_dir).unwrap();
    std::fs::write(case_dir.join("song.mp3.part"), b"partial").unwrap();
    std::fs::write(case_dir.join("song.mp3"), b"complete").unwrap();

    let index = DedupIndex::open(dir.path()).unwrap();
    let count = index.scan_and_register_cases(dir.path()).unwrap();
    assert_eq!(count, 1, "only the complete file is indexed");
}

#[test]
fn test_remove_part_files_deletes_strays() {
    let dir = tempfile::tempdir().unwrap();
    let assets = dir.path().join("case/5/assets");
    let defaults = dir.path().join("defaults/music/Game");
    std::fs::create_dir_all(&assets).unwrap();
    std::fs::create_dir_all(&defaults).unwrap();
    std::fs::write(assets.join("a.mp3.part"), b"partial").unwrap();
    std::fs::write(assets.join("a.mp3"), b"complete").unwrap();
    std::fs::write(defaults.join("b.ogg.part"), b"partial").unwrap();

    let removed = crate::downloader::cleanup::remove_part_files(dir.path());
    assert_eq!(removed, 2, "both strays must be removed");
    assert!(!assets.join("a.mp3.part").exists());
    assert!(!defaults.join("b.ogg.part").exists());
    assert!(assets.join("a.mp3").exists(), "complete files must survive");
}
