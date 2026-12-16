use super::*;
use crate::importer::aaoffline_helpers::*;
use std::path::PathBuf;

#[test]
fn test_extract_trial_information_basic() {
    let html = r#"<html>
<script>
var trial_information = {"author":"TestUser","author_id":123,"can_read":true,"can_write":false,"format":"Def6","id":42,"language":"en","last_edit_date":1611519081,"sequence":null,"title":"Test Case"};
var initial_trial_data = {"frames":[]};
</script>
</html>"#;
    let info = extract_trial_information(html).unwrap();
    assert_eq!(info.id, 42);
    assert_eq!(info.title, "Test Case");
    assert_eq!(info.author, "TestUser");
    assert_eq!(info.language, "en");
    assert_eq!(info.format, "Def6");
    assert!(info.sequence.is_none());
}

#[test]
fn test_extract_trial_data_basic() {
    let html = r#"var initial_trial_data = {"frames":[0,{"id":1}],"profiles":[0]};"#;
    let data = extract_trial_data(html).unwrap();
    assert!(data["frames"].is_array());
    assert_eq!(data["frames"].as_array().unwrap().len(), 2);
}

#[test]
fn test_extract_trial_data_nested_braces() {
    let html = r#"var initial_trial_data = {"a":{"b":{"c":1}},"d":[{"e":2}]}; var other = 1;"#;
    let data = extract_trial_data(html).unwrap();
    assert_eq!(data["a"]["b"]["c"], 1);
    assert_eq!(data["d"][0]["e"], 2);
}

#[test]
fn test_extract_trial_data_escaped_quotes() {
    let html = r#"var initial_trial_data = {"text":"He said \"hello\""};"#;
    let data = extract_trial_data(html).unwrap();
    assert_eq!(data["text"].as_str().unwrap(), r#"He said "hello""#);
}

#[test]
fn test_import_aaoffline_with_default_sprites() {
    let source = tempfile::tempdir().unwrap();
    let engine = tempfile::tempdir().unwrap();

    // HTML carrying a getDefaultSpriteUrl override, as the aaoffline downloader emits it
    let html = r#"<html>
<script>
var trial_information = {"author":"Test","author_id":1,"can_read":true,"can_write":false,"format":"Def6","id":77777,"language":"en","last_edit_date":1000000,"sequence":null,"title":"Sprite Test"};
var initial_trial_data = {"profiles":[0,{"icon":"assets/icon.png","short_name":"Phoenix","base":"Phoenix","custom_sprites":[]}],"frames":[0],"evidence":[0],"places":[0],"cross_examinations":[0]};
function getDefaultSpriteUrl(base, sprite_id, status)
{
if (base === 'Phoenix' && sprite_id === 1 && status === 'talking') return 'assets/1-aaa.gif';
if (base === 'Phoenix' && sprite_id === 1 && status === 'still') return 'assets/1-bbb.gif';
if (base === 'Phoenix' && sprite_id === 2 && status === 'talking') return 'assets/2-ccc.gif';
return 'data:image/gif;base64,'
}
</script>
</html>"#;
    fs::write(source.path().join("index.html"), html).unwrap();

    let assets_dir = source.path().join("assets");
    fs::create_dir_all(&assets_dir).unwrap();
    fs::write(assets_dir.join("icon.png"), b"icon").unwrap();
    fs::write(assets_dir.join("1-aaa.gif"), b"talking1").unwrap();
    fs::write(assets_dir.join("1-bbb.gif"), b"still1").unwrap();
    fs::write(assets_dir.join("2-ccc.gif"), b"talking2").unwrap();

    let manifest = import_aaoffline(source.path(), engine.path(), None, None).unwrap().manifest;
    assert_eq!(manifest.case_id, 77777);
    assert_eq!(manifest.assets.shared_defaults, 3, "Should have 3 default sprites");
    assert_eq!(manifest.assets.case_specific, 4); // One icon plus 3 sprite files in assets/

    // Check that default sprites landed in the right places
    assert!(engine.path().join("defaults/images/chars/Phoenix/1.gif").exists(),
        "talking sprite should exist");
    assert!(engine.path().join("defaults/images/charsStill/Phoenix/1.gif").exists(),
        "still sprite should exist");
    assert!(engine.path().join("defaults/images/chars/Phoenix/2.gif").exists(),
        "talking sprite 2 should exist");
}

#[test]
fn test_import_aaoffline_missing_index() {
    let dir = tempfile::tempdir().unwrap();
    let result = import_aaoffline(dir.path(), dir.path(), None, None);
    assert!(result.is_err());
    assert!(result.unwrap_err().to_string().contains("No index.html found"));
}

#[test]
fn test_import_aaoffline_full() {
    let source = tempfile::tempdir().unwrap();
    let engine = tempfile::tempdir().unwrap();

    // Write a minimal index.html
    let html = r#"<html>
<script>
var trial_information = {"author":"Tester","author_id":1,"can_read":true,"can_write":false,"format":"Def6","id":99999,"language":"fr","last_edit_date":1000000,"sequence":null,"title":"Import Test"};
var initial_trial_data = {"profiles":[0,{"icon":"assets/icon.png","short_name":"Hero","custom_sprites":[]}],"frames":[0],"evidence":[0],"places":[0],"cross_examinations":[0]};
</script>
</html>"#;
    fs::write(source.path().join("index.html"), html).unwrap();

    // Create the asset files
    let assets_dir = source.path().join("assets");
    fs::create_dir_all(&assets_dir).unwrap();
    fs::write(assets_dir.join("icon.png"), "fake png data").unwrap();
    fs::write(assets_dir.join("bg.jpg"), "fake jpg data").unwrap();

    let manifest = import_aaoffline(source.path(), engine.path(), None, None).unwrap().manifest;

    assert_eq!(manifest.case_id, 99999);
    assert_eq!(manifest.title, "Import Test");
    assert_eq!(manifest.author, "Tester");
    assert_eq!(manifest.language, "fr");
    assert_eq!(manifest.assets.total_downloaded, 2);
    assert!(manifest.failed_assets.is_empty());

    // Check that the files were created
    let case_dir = engine.path().join("case/99999");
    assert!(case_dir.join("manifest.json").exists());
    assert!(case_dir.join("trial_info.json").exists());
    assert!(case_dir.join("trial_data.json").exists());
    assert!(case_dir.join("assets/icon.png").exists());
    assert!(case_dir.join("assets/bg.jpg").exists());

    // Check the rewritten URLs in trial_data
    let data_str = fs::read_to_string(case_dir.join("trial_data.json")).unwrap();
    let data: serde_json::Value = serde_json::from_str(&data_str).unwrap();
    assert_eq!(
        data["profiles"][1]["icon"].as_str().unwrap(),
        "case/99999/assets/icon.png"
    );
}

/// Integration test that parses the real aaoffline download when it's present.
#[test]
fn test_parse_real_aaoffline_download() {
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    let source_dir = manifest_dir
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("Random/Ace Prosecutor Zero 1  A Trial in the Rain_102059");

    if !source_dir.exists() {
        eprintln!("Skipping: real aaoffline download not found at {}", source_dir.display());
        return;
    }

    let html = fs::read_to_string(source_dir.join("index.html")).unwrap();

    // Read trial_information
    let info = extract_trial_information(&html).unwrap();
    assert_eq!(info.id, 102059);
    assert_eq!(info.title, "Ace Prosecutor Zero 1 | A Trial in the Rain");
    assert_eq!(info.author, "Exedeb");
    assert_eq!(info.language, "en");
    assert_eq!(info.format, "Def6");

    // Read the large trial_data JSON
    let data = extract_trial_data(&html).unwrap();
    assert!(data["frames"].is_array());
    assert!(data["profiles"].is_array());
    let frames = data["frames"].as_array().unwrap();
    assert!(frames.len() > 100, "Expected many frames, got {}", frames.len());
    let profiles = data["profiles"].as_array().unwrap();
    assert!(profiles.len() > 5, "Expected several profiles, got {}", profiles.len());

    // Check the asset references in the parsed data
    // Profile icons are expected to point at assets/
    let first_profile = &profiles[1]; // Profile 0 is a sentinel, so take the first real profile
    let icon = first_profile["icon"].as_str().unwrap_or("");
    assert!(icon.starts_with("assets/"), "Profile icon should start with 'assets/', got: {}", icon);

    // Run a full import into a temp dir
    let engine = tempfile::tempdir().unwrap();
    let manifest = import_aaoffline(&source_dir, engine.path(), None, None).unwrap().manifest;
    assert_eq!(manifest.case_id, 102059);
    assert!(manifest.assets.total_downloaded > 300, "Expected 300+ assets, got {}", manifest.assets.total_downloaded);
    assert!(manifest.assets.total_size_bytes > 10_000_000, "Expected 10MB+ of assets");

    // Check that trial_data was rewritten correctly
    let case_dir = engine.path().join("case/102059");
    let data_str = fs::read_to_string(case_dir.join("trial_data.json")).unwrap();
    assert!(data_str.contains("case/102059/assets/"), "URLs should be rewritten to case/102059/assets/");
    assert!(!data_str.contains("\"assets/"), "No raw 'assets/' refs should remain");
}

#[test]
fn test_import_aaoffline_duplicate_rejected() {
    let source = tempfile::tempdir().unwrap();
    let engine = tempfile::tempdir().unwrap();

    let html = r#"<html>
<script>
var trial_information = {"author":"A","author_id":1,"can_read":true,"can_write":false,"format":"Def6","id":12345,"language":"en","last_edit_date":0,"sequence":null,"title":"Dup Test"};
var initial_trial_data = {"frames":[0]};
</script>
</html>"#;
    fs::write(source.path().join("index.html"), html).unwrap();

    // The first import should succeed
    let _ = import_aaoffline(source.path(), engine.path(), None, None).unwrap();

    // A second import should fail as a duplicate
    let result = import_aaoffline(source.path(), engine.path(), None, None);
    assert!(result.is_err());
    assert!(result.unwrap_err().to_string().contains("already exists"));
}

/// Regression: import sanitizes filenames with URL-unsafe characters (like +, #, &)
/// so they can be served over HTTP without trouble.
#[test]
fn test_import_aaoffline_sanitizes_filenames() {
    let source = tempfile::tempdir().unwrap();
    let engine = tempfile::tempdir().unwrap();

    let html = r#"<html>
<script>
var trial_information = {"author":"A","author_id":1,"can_read":true,"can_write":false,"format":"Def6","id":55555,"language":"en","last_edit_date":0,"sequence":null,"title":"Sanitize Test"};
var initial_trial_data = {"frames":[0],"profiles":[0,{"icon":"assets/pioggia+car-123.png","short_name":"Test","custom_sprites":[]}],"evidence":[0],"places":[0],"cross_examinations":[0]};
</script>
</html>"#;
    fs::write(source.path().join("index.html"), html).unwrap();

    let assets_dir = source.path().join("assets");
    fs::create_dir_all(&assets_dir).unwrap();
    // Files with troublesome characters
    fs::write(assets_dir.join("pioggia+car-123.png"), "img data").unwrap();
    fs::write(assets_dir.join("file#with&special-456.mp3"), "audio data").unwrap();
    fs::write(assets_dir.join("normal-file-789.gif"), "gif data").unwrap();

    let manifest = import_aaoffline(source.path(), engine.path(), None, None).unwrap().manifest;
    let case_dir = engine.path().join("case/55555");

    // Sanitized files should exist (+ becomes -, # becomes -, & becomes -)
    assert!(case_dir.join("assets/pioggia-car-123.png").exists(),
        "File with + should be renamed with - on disk");
    assert!(case_dir.join("assets/file-with-special-456.mp3").exists(),
        "File with # and & should be renamed with - on disk");
    // A normal filename stays as it is
    assert!(case_dir.join("assets/normal-file-789.gif").exists(),
        "Normal file should keep its name");

    // The original unsanitized names must not exist
    assert!(!case_dir.join("assets/pioggia+car-123.png").exists(),
        "Original file with + should not exist");

    // trial_data.json points at the sanitized filenames
    let data_str = fs::read_to_string(case_dir.join("trial_data.json")).unwrap();
    assert!(data_str.contains("case/55555/assets/pioggia-car-123.png"),
        "trial_data.json should reference the sanitized filename");
    assert!(!data_str.contains("pioggia+car"),
        "trial_data.json should not contain the unsanitized filename");

    // The manifest asset_map maps old names to new ones
    assert_eq!(manifest.assets.total_downloaded, 3);
}

/// Regression: sanitize_imported_filename handles every URL-unsafe character.
#[test]
fn test_sanitize_imported_filename() {
    assert_eq!(sanitize_imported_filename("pioggia+car-123.mp3"), "pioggia-car-123.mp3");
    assert_eq!(sanitize_imported_filename("file#fragment-456.png"), "file-fragment-456.png");
    assert_eq!(sanitize_imported_filename("a&b=c-789.gif"), "a-b-c-789.gif");
    assert_eq!(sanitize_imported_filename("100%done-111.jpg"), "100-done-111.jpg");
    assert_eq!(sanitize_imported_filename("normal-file_ok-222.mp3"), "normal-file_ok-222.mp3");
    // Already-safe filenames pass through untouched
    assert_eq!(sanitize_imported_filename("safe-name-333.png"), "safe-name-333.png");
}

#[test]
fn test_sanitize_imported_filename_preserves_extension_case() {
    // The extension gets lowercased
    assert_eq!(sanitize_imported_filename("image.PNG"), "image.png");
    assert_eq!(sanitize_imported_filename("music.MP3"), "music.mp3");
    assert_eq!(sanitize_imported_filename("sprite.GIF"), "sprite.gif");
    assert_eq!(sanitize_imported_filename("normal.jpg"), "normal.jpg");
    // Mixed-case extension
    assert_eq!(sanitize_imported_filename("file.JpG"), "file.jpg");
}

/// sanitize_imported_filename returns only the sanitized name when there's no extension.
#[test]
fn test_sanitize_imported_filename_no_extension() {
    assert_eq!(sanitize_imported_filename("filename"), "filename");
    assert_eq!(sanitize_imported_filename("file+name"), "file-name");
    assert_eq!(sanitize_imported_filename("a&b#c"), "a-b-c");
    // A name made only of invalid characters
    assert_eq!(sanitize_imported_filename("+++"), "---");
}

#[test]
fn test_extract_default_sprite_mappings() {
    let html = r#"
function getDefaultSpriteUrl(base, sprite_id, status)
{
if (base === 'Phoenix' && sprite_id === 1 && status === 'talking') return 'assets/1-abc.gif';
if (base === 'Phoenix' && sprite_id === 1 && status === 'still') return 'assets/1-def.gif';
if (base === 'Edgeworth' && sprite_id === 3 && status === 'startup') return 'assets/3-ghi.gif';
return 'data:image/gif;base64,'
}
"#;
    let mappings = extract_default_sprite_mappings(html);
    assert_eq!(mappings.len(), 3);

    assert_eq!(mappings[0].base, "Phoenix");
    assert_eq!(mappings[0].sprite_id, 1);
    assert_eq!(mappings[0].status, "talking");
    assert_eq!(mappings[0].asset_path, "assets/1-abc.gif");

    assert_eq!(mappings[1].base, "Phoenix");
    assert_eq!(mappings[1].status, "still");

    assert_eq!(mappings[2].base, "Edgeworth");
    assert_eq!(mappings[2].sprite_id, 3);
    assert_eq!(mappings[2].status, "startup");
}

#[test]
fn test_extract_voice_mappings() {
    let html = r#"
function getVoiceUrl(voice_id, ext) {
if (-voice_id === 1 && ext === 'opus') return 'assets/voice_singleblip_1-abc123.opus';
if (-voice_id === 2 && ext === 'wav') return 'assets/voice_singleblip_2-def456.wav';
if (-voice_id === 3 && ext === 'mp3') return 'assets/voice_singleblip_3-ghi789.mp3';
return null;
}
"#;
    let mappings = extract_voice_mappings(html);
    assert_eq!(mappings.len(), 3);

    assert_eq!(mappings[0].voice_id, 1);
    assert_eq!(mappings[0].ext, "opus");
    assert_eq!(mappings[0].asset_path, "assets/voice_singleblip_1-abc123.opus");

    assert_eq!(mappings[1].voice_id, 2);
    assert_eq!(mappings[1].ext, "wav");
    assert_eq!(mappings[1].asset_path, "assets/voice_singleblip_2-def456.wav");

    assert_eq!(mappings[2].voice_id, 3);
    assert_eq!(mappings[2].ext, "mp3");
}

#[test]
fn test_extract_voice_mappings_empty() {
    let mappings = extract_voice_mappings("no matching patterns here");
    assert!(mappings.is_empty());
}

#[test]
fn test_extract_default_place_mappings() {
    let html = r#"
var default_places = [
  { "id": -1, "image": "assets/aj_courtroom-16637394819900123171.jpg" },
  { "id": -2, "image": "assets/aj_courtroom_benches-98765432101234567.gif" },
  { "id": -3, "image": "Ressources/Images/default.jpg" }
];
"#;
    let mappings = extract_default_place_mappings(html);
    // Only assets/ paths get extracted, not Ressources/ paths
    assert_eq!(mappings.len(), 2);

    // Background: no _benches, _glass, _bench-, or detention_center gif marker
    assert_eq!(mappings[0].asset_path, "assets/aj_courtroom-16637394819900123171.jpg");
    assert!(mappings[0].dest_path.contains("backgrounds"));
    assert!(mappings[0].dest_path.contains("aj_courtroom.jpg"));

    // Foreground because of the _benches suffix
    assert_eq!(mappings[1].asset_path, "assets/aj_courtroom_benches-98765432101234567.gif");
    assert!(mappings[1].dest_path.contains("foreground_objects"));
    assert!(mappings[1].dest_path.contains("aj_courtroom_benches.gif"));
}

#[test]
fn test_extract_default_place_mappings_empty() {
    let mappings = extract_default_place_mappings("no image paths here");
    assert!(mappings.is_empty());
}

#[test]
fn test_copy_default_sprites() {
    let source = tempfile::tempdir().unwrap();
    let engine = tempfile::tempdir().unwrap();

    // Create stand-in asset files
    let assets_dir = source.path().join("assets");
    fs::create_dir_all(&assets_dir).unwrap();
    fs::write(assets_dir.join("1-abc.gif"), b"talking_gif").unwrap();
    fs::write(assets_dir.join("1-def.gif"), b"still_gif").unwrap();
    fs::write(assets_dir.join("3-ghi.gif"), b"startup_gif").unwrap();

    let mappings = vec![
        DefaultSpriteMapping { base: "Phoenix".into(), sprite_id: 1, status: "talking".into(), asset_path: "assets/1-abc.gif".into() },
        DefaultSpriteMapping { base: "Phoenix".into(), sprite_id: 1, status: "still".into(), asset_path: "assets/1-def.gif".into() },
        DefaultSpriteMapping { base: "Edgeworth".into(), sprite_id: 3, status: "startup".into(), asset_path: "assets/3-ghi.gif".into() },
    ];

    let (copied, bytes) = copy_default_sprites(&mappings, source.path(), engine.path());
    assert_eq!(copied, 3);
    assert!(bytes > 0);

    // Check that the files landed in the right places
    assert!(engine.path().join("defaults/images/chars/Phoenix/1.gif").exists());
    assert!(engine.path().join("defaults/images/charsStill/Phoenix/1.gif").exists());
    assert!(engine.path().join("defaults/images/charsStartup/Edgeworth/3.gif").exists());

    // A second run should skip files that already exist
    let (copied2, _) = copy_default_sprites(&mappings, source.path(), engine.path());
    assert_eq!(copied2, 0);
}

// --- Tests for batch import ---

fn make_aaoffline_case(dir: &std::path::Path, case_id: u32, title: &str) {
    fs::create_dir_all(dir).unwrap();
    let html = format!(
        r#"<html>
<script>
var trial_information = {{"author":"BatchTester","author_id":1,"can_read":true,"can_write":false,"format":"Def6","id":{},"language":"en","last_edit_date":1000000,"sequence":null,"title":"{}"}};
var initial_trial_data = {{"profiles":[0,{{"icon":"","short_name":"Hero","custom_sprites":[]}}],"frames":[0],"evidence":[0],"places":[0],"cross_examinations":[0]}};
</script>
</html>"#,
        case_id, title
    );
    fs::write(dir.join("index.html"), html).unwrap();
}

#[test]
fn test_import_aaoffline_batch_multiple_subfolders() {
    let source = tempfile::tempdir().unwrap();
    let engine = tempfile::tempdir().unwrap();

    make_aaoffline_case(&source.path().join("case1"), 70001, "Batch Part 1");
    make_aaoffline_case(&source.path().join("case2"), 70002, "Batch Part 2");
    make_aaoffline_case(&source.path().join("case3"), 70003, "Batch Part 3");

    let result = import_aaoffline_batch(source.path(), engine.path(), None, None, None).unwrap();
    assert_eq!(result.batch_manifests.len(), 3, "Should import 3 cases");

    let ids: Vec<u32> = result.batch_manifests.iter().map(|m| m.case_id).collect();
    assert!(ids.contains(&70001));
    assert!(ids.contains(&70002));
    assert!(ids.contains(&70003));
}

#[test]
fn test_import_aaoffline_batch_skips_existing() {
    let source = tempfile::tempdir().unwrap();
    let engine = tempfile::tempdir().unwrap();

    // Import case1 on its own first
    make_aaoffline_case(&source.path().join("case1"), 70010, "Already There");
    let _ = import_aaoffline(&source.path().join("case1"), engine.path(), None, None).unwrap();

    // Now batch import case1 and case2 together
    make_aaoffline_case(&source.path().join("case2"), 70011, "New Case");
    let result = import_aaoffline_batch(source.path(), engine.path(), None, None, None).unwrap();

    // case1 is skipped quietly because it already exists, while case2 succeeds
    assert_eq!(result.batch_manifests.len(), 1, "Only new case should be in manifests");
    assert_eq!(result.batch_manifests[0].case_id, 70011);
}

#[test]
fn test_import_aaoffline_batch_with_root_and_subfolders() {
    let source = tempfile::tempdir().unwrap();
    let engine = tempfile::tempdir().unwrap();

    // Root case: index.html sits in the parent dir
    make_aaoffline_case(source.path(), 70020, "Root Case");
    // A case in a subfolder
    make_aaoffline_case(&source.path().join("sub1"), 70021, "Sub Case");

    let result = import_aaoffline_batch(source.path(), engine.path(), None, None, None).unwrap();
    assert_eq!(result.batch_manifests.len(), 2, "Root + subfolder should both import");

    let ids: Vec<u32> = result.batch_manifests.iter().map(|m| m.case_id).collect();
    assert!(ids.contains(&70020));
    assert!(ids.contains(&70021));
}

#[test]
fn test_import_aaoffline_batch_empty_folder() {
    let source = tempfile::tempdir().unwrap();
    let engine = tempfile::tempdir().unwrap();

    let result = import_aaoffline_batch(source.path(), engine.path(), None, None, None);
    assert!(result.is_err(), "Empty folder should return error");
    assert!(result.unwrap_err().to_string().contains("No index.html found"));
}

// --- Collection data validation ---

/// Helper that returns the path to the test data directory.
fn test_data_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("test-data")
}

/// All 6 test manifests should be valid and carry the right sequence metadata.
#[test]
fn test_collection_manifests_valid() {
    let base = test_data_dir();
    let collections = [
        ("collection-a", &[99901u32, 99902][..], "Test A - Explicit Redirect"),
        ("collection-b", &[99903u32, 99904][..], "Test B - Auto-Continue (action=0)"),
        ("collection-c", &[99905u32, 99906][..], "Test C - Auto-Continue (no GameOver)"),
    ];

    for (folder, ids, expected_title) in &collections {
        for &id in *ids {
            let case_dir = base.join(folder).join(id.to_string());
            let manifest = read_manifest(&case_dir)
                .unwrap_or_else(|e| panic!("Failed to read manifest for {}: {}", id, e));
            assert_eq!(manifest.case_id, id);
            assert_eq!(manifest.author, "TestBot");
            assert_eq!(manifest.language, "en");
            assert_eq!(manifest.format, "Def6");
            assert!(manifest.sequence.is_some(), "Case {} should have sequence", id);

            let seq = manifest.sequence.as_ref().unwrap();
            assert_eq!(seq["title"].as_str().unwrap(), *expected_title,
                "Case {} sequence title mismatch", id);
            let list = seq["list"].as_array().unwrap();
            assert_eq!(list.len(), 2, "Case {} should list 2 parts", id);
        }
    }
}

/// Collection A Part 1: the last frame has GameOver with action=val=1, an explicit next.
#[test]
fn test_collection_a_part1_has_gameover_next() {
    let data_str = fs::read_to_string(
        test_data_dir().join("collection-a/99901/trial_data.json")
    ).unwrap();
    let data: serde_json::Value = serde_json::from_str(&data_str).unwrap();
    let frames = data["frames"].as_array().unwrap();
    let last = &frames[frames.len() - 1];

    assert_eq!(last["action_name"], "GameOver");
    assert_eq!(last["action_parameters"]["global"]["action"], "val=1");
}

/// Collection A Part 2: no GameOver, since it's the destination part and just runs out.
#[test]
fn test_collection_a_part2_no_gameover() {
    let data_str = fs::read_to_string(
        test_data_dir().join("collection-a/99902/trial_data.json")
    ).unwrap();
    let data: serde_json::Value = serde_json::from_str(&data_str).unwrap();
    let frames = data["frames"].as_array().unwrap();
    for (i, frame) in frames.iter().enumerate() {
        if !frame.is_object() { continue; }
        assert_ne!(frame["action_name"].as_str().unwrap_or(""), "GameOver",
            "Collection A Part 2 frame {} should NOT have GameOver", i);
    }
}

/// Collection B Part 1: the last frame has GameOver with action=val=0, which ends without moving on.
#[test]
fn test_collection_b_part1_has_gameover_end() {
    let data_str = fs::read_to_string(
        test_data_dir().join("collection-b/99903/trial_data.json")
    ).unwrap();
    let data: serde_json::Value = serde_json::from_str(&data_str).unwrap();
    let frames = data["frames"].as_array().unwrap();
    let last = &frames[frames.len() - 1];

    assert_eq!(last["action_name"], "GameOver");
    assert_eq!(last["action_parameters"]["global"]["action"], "val=0");
}

/// Collection C Part 1: no GameOver at all; it just runs out of frames.
#[test]
fn test_collection_c_part1_no_gameover() {
    let data_str = fs::read_to_string(
        test_data_dir().join("collection-c/99905/trial_data.json")
    ).unwrap();
    let data: serde_json::Value = serde_json::from_str(&data_str).unwrap();
    let frames = data["frames"].as_array().unwrap();
    for (i, frame) in frames.iter().enumerate() {
        if !frame.is_object() { continue; }
        assert_ne!(frame["action_name"].as_str().unwrap_or(""), "GameOver",
            "Collection C Part 1 frame {} should NOT have GameOver", i);
    }
}

/// Roundtrip each test collection through export and import.
#[test]
fn test_export_import_collections_roundtrip() {
    let base = test_data_dir();
    let collections: Vec<(&str, Vec<u32>, &str)> = vec![
        ("collection-a", vec![99901, 99902], "Test Collection A - Explicit Redirect"),
        ("collection-b", vec![99903, 99904], "Test Collection B - Auto-Continue (action=0)"),
        ("collection-c", vec![99905, 99906], "Test Collection C - Auto-Continue (no GameOver)"),
    ];

    for (folder, ids, title) in &collections {
        let engine_export = tempfile::tempdir().unwrap();
        let engine_import = tempfile::tempdir().unwrap();
        let tmp = tempfile::tempdir().unwrap();

        // Copy the test data into engine_export
        for &id in ids {
            let src = base.join(folder).join(id.to_string());
            let dst = engine_export.path().join("case").join(id.to_string());
            fs::create_dir_all(&dst).unwrap();
            for name in &["manifest.json", "trial_info.json", "trial_data.json"] {
                let src_file = src.join(name);
                if src_file.exists() {
                    fs::copy(&src_file, dst.join(name)).unwrap();
                }
            }
        }

        // Build the sequence list
        let seq_list: Vec<serde_json::Value> = ids.iter().map(|&id| {
            let m = read_manifest(
                &engine_export.path().join("case").join(id.to_string())
            ).unwrap();
            serde_json::json!({"id": id, "title": m.title})
        }).collect();

        let export_path = tmp.path().join("test.aaocase");
        let size = export_sequence(
            &ids, title, &serde_json::Value::Array(seq_list),
            engine_export.path(), &export_path, None, None, true,
        ).unwrap();
        assert!(size > 0, "{} export should have non-zero size", folder);

        // Import it back
        let manifest = import_aaocase_zip(&export_path, engine_import.path(), None, None).unwrap().manifest;
        assert_eq!(manifest.case_id, ids[0], "{} first case should match", folder);

        // Check that every part is present
        for &id in ids {
            let case_dir = engine_import.path().join("case").join(id.to_string());
            assert!(case_dir.join("manifest.json").exists(),
                "{} case {} manifest should exist after import", folder, id);
            assert!(case_dir.join("trial_data.json").exists(),
                "{} case {} trial_data should exist after import", folder, id);
        }
    }
}

// --- Integration test: import, then check every asset on disk ---

/// Walk a JSON value and collect every string that looks like a server asset path.
fn collect_asset_paths(value: &serde_json::Value, paths: &mut Vec<String>) {
    match value {
        serde_json::Value::String(s) => {
            if s.starts_with("case/") || s.starts_with("defaults/") {
                paths.push(s.clone());
            }
        }
        serde_json::Value::Array(arr) => {
            for item in arr { collect_asset_paths(item, paths); }
        }
        serde_json::Value::Object(map) => {
            for (_, v) in map { collect_asset_paths(v, paths); }
        }
        _ => {}
    }
}

#[test]
fn test_import_aaoffline_all_trial_data_assets_exist_on_disk() {
    let source = tempfile::tempdir().unwrap();
    let engine = tempfile::tempdir().unwrap();

    // Build an aaoffline source with several asset types in trial_data
    let html = r#"<html>
<script>
var trial_information = {"author":"IntegrationTester","author_id":1,"can_read":true,"can_write":false,"format":"Def6","id":80001,"language":"en","last_edit_date":1000000,"sequence":null,"title":"Integration Test"};
var initial_trial_data = {
    "profiles":[0,{
        "icon":"assets/icon-abc.png",
        "short_name":"Hero",
        "custom_sprites":[{"talking":"assets/sprite-def.gif","still":"","startup":""}]
    }],
    "music":[0,{"path":"assets/track-ghi.mp3","external":"1"}],
    "sounds":[0,{"path":"assets/sfx-jkl.wav","external":"1"}],
    "frames":[0],
    "evidence":[0],
    "places":[0],
    "cross_examinations":[0]
};
</script>
</html>"#;
    fs::write(source.path().join("index.html"), html).unwrap();

    // Write out the asset files
    let assets_dir = source.path().join("assets");
    fs::create_dir_all(&assets_dir).unwrap();
    fs::write(assets_dir.join("icon-abc.png"), b"fake png data 1").unwrap();
    fs::write(assets_dir.join("sprite-def.gif"), b"fake gif data 2").unwrap();
    fs::write(assets_dir.join("track-ghi.mp3"), b"fake mp3 data 3").unwrap();
    fs::write(assets_dir.join("sfx-jkl.wav"), b"fake wav data 4").unwrap();

    // Run the import
    let output = import_aaoffline(source.path(), engine.path(), None, None).unwrap();
    assert_eq!(output.manifest.case_id, 80001);
    assert_eq!(output.manifest.assets.total_downloaded, 4);

    // Read back the imported trial_data.json
    let case_dir = engine.path().join("case/80001");
    let td_text = fs::read_to_string(case_dir.join("trial_data.json")).unwrap();
    let td: serde_json::Value = serde_json::from_str(&td_text).unwrap();

    // Gather every server path in trial_data
    let mut asset_paths = Vec::new();
    collect_asset_paths(&td, &mut asset_paths);

    assert!(!asset_paths.is_empty(), "trial_data should contain asset paths");

    // Each path referenced in trial_data needs a file on disk
    for path in &asset_paths {
        assert!(
            engine.path().join(path).is_file(),
            "Asset path '{}' from trial_data does not exist on disk at '{}'",
            path,
            engine.path().join(path).display()
        );
    }
}

#[test]
fn test_import_aaoffline_deduped_assets_exist_on_disk() {
    let source = tempfile::tempdir().unwrap();
    let engine = tempfile::tempdir().unwrap();

    // Pre-create a case with a matching asset so dedup gets triggered
    let existing_content = b"shared audio content";
    let existing_case_dir = engine.path().join("case/79999");
    fs::create_dir_all(existing_case_dir.join("assets")).unwrap();
    fs::write(existing_case_dir.join("assets/shared-sound.mp3"), existing_content).unwrap();

    // Write a minimal manifest for the existing case
    let manifest = crate::downloader::manifest::CaseManifest {
        case_id: 79999,
        title: "Existing".to_string(),
        author: "Test".to_string(),
        language: "en".to_string(),
        download_date: "2025-01-01".to_string(),
        format: "v6".to_string(),
        sequence: None,
        assets: crate::downloader::manifest::AssetSummary {
            case_specific: 1, shared_defaults: 0, total_downloaded: 1, total_size_bytes: 20,
        },
        asset_map: {
            let mut m = std::collections::HashMap::new();
            m.insert("http://example.com/shared-sound.mp3".to_string(), "assets/shared-sound.mp3".to_string());
            m
        },
        failed_assets: vec![],
        has_plugins: false,
        has_case_config: false,
    };
    crate::downloader::manifest::write_manifest(&manifest, &existing_case_dir).unwrap();
    fs::write(existing_case_dir.join("trial_data.json"), r#"{"frames":[0],"profiles":[0,{"custom_sprites":[{"talking":"case/79999/assets/shared-sound.mp3","still":"","startup":""}]}]}"#).unwrap();

    // Register the existing case asset in the dedup index, then drop the handle to release the write lock
    {
        let index = crate::downloader::dedup::DedupIndex::open(engine.path()).unwrap();
        let hash = xxhash_rust::xxh3::xxh3_64(existing_content);
        index.register("case/79999/assets/shared-sound.mp3", existing_content.len() as u64, hash).unwrap();
    }

    // Build an aaoffline source whose asset matches the existing one
    let html = r#"<html>
<script>
var trial_information = {"author":"DedupTester","author_id":1,"can_read":true,"can_write":false,"format":"Def6","id":80002,"language":"en","last_edit_date":1000000,"sequence":null,"title":"Dedup Integration Test"};
var initial_trial_data = {
    "profiles":[0,{
        "icon":"",
        "short_name":"Hero",
        "custom_sprites":[{"talking":"assets/shared-sound.mp3","still":"","startup":""}]
    }],
    "frames":[0],
    "evidence":[0],
    "places":[0],
    "cross_examinations":[0]
};
</script>
</html>"#;
    fs::write(source.path().join("index.html"), html).unwrap();
    let assets_dir = source.path().join("assets");
    fs::create_dir_all(&assets_dir).unwrap();
    fs::write(assets_dir.join("shared-sound.mp3"), existing_content).unwrap();

    // Import it; the matching content should trigger dedup
    let output = import_aaoffline(source.path(), engine.path(), None, None).unwrap();
    assert_eq!(output.manifest.case_id, 80002);
    assert!(output.dedup_saved_bytes > 0, "Should have deduped at least 1 file");

    // Read trial_data and check that every referenced path exists on disk
    let case_dir = engine.path().join("case/80002");
    let td_text = fs::read_to_string(case_dir.join("trial_data.json")).unwrap();
    let td: serde_json::Value = serde_json::from_str(&td_text).unwrap();

    let mut asset_paths = Vec::new();
    collect_asset_paths(&td, &mut asset_paths);

    for path in &asset_paths {
        assert!(
            engine.path().join(path).is_file(),
            "Deduped asset path '{}' from trial_data does not exist on disk at '{}'",
            path,
            engine.path().join(path).display()
        );
    }

    // The deduped asset belongs under defaults/shared/, not case/80002/assets/
    let manifest = crate::downloader::manifest::read_manifest(&case_dir).unwrap();
    let shared_path = &manifest.asset_map["assets/shared-sound.mp3"];
    assert!(
        shared_path.starts_with("defaults/shared/"),
        "Deduped asset should point to defaults/shared/, got: {}", shared_path
    );
}
