use super::*;

struct Layout {
    root: tempfile::TempDir,
}

impl Layout {
    fn new() -> Self {
        Self { root: tempfile::tempdir().unwrap() }
    }
    fn path(&self, relative: &str) -> PathBuf {
        self.root.path().join(relative)
    }
    fn windows(&self) -> Environment {
        Environment {
            data_override: None,
            appimage: None,
            appdir: None,
            exe: self.path("app/player.exe"),
            windows: true,
            resource_engine: self.path("app/engine"),
            profile_dir: self.path("profile/engine"),
        }
    }
    fn appimage(&self) -> Environment {
        Environment {
            appimage: Some(self.path("usb/Player.AppImage")),
            appdir: Some(self.path("mount")),
            exe: self.path("mount/usr/bin/player"),
            windows: false,
            resource_engine: self.path("mount/usr/lib/engine"),
            ..self.windows()
        }
    }
    fn case(&self, data_dir: &str, id: u32) {
        let dir = self.path(data_dir).join("case").join(id.to_string());
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("manifest.json"), "{}").unwrap();
    }
}

#[test]
fn windows_keeps_data_beside_the_program() {
    let l = Layout::new();
    let got = resolve(&l.windows()).unwrap();
    assert_eq!(got.data_dir, l.path("app/engine"));
    assert_eq!(got.engine_dir, l.path("app/engine"));
    assert!(got.extract_engine && !got.profile_fallback);
}

#[test]
fn appimage_keeps_data_in_a_folder_beside_the_file() {
    let l = Layout::new();
    let got = resolve(&l.appimage()).unwrap();
    assert_eq!(got.data_dir, l.path("usb/aao-data"));
    assert_eq!(got.engine_dir, l.path("mount/usr/lib/engine"));
    assert!(!got.extract_engine && !got.profile_fallback);
}

#[test]
fn appimage_variables_inherited_from_another_appimage_are_ignored() {
    let l = Layout::new();
    let env = Environment { exe: l.path("elsewhere/player"), ..l.appimage() };
    let got = resolve(&env).unwrap();
    assert_eq!(got.data_dir, l.path("profile/engine"));
    assert!(!got.profile_fallback, "not portable, so nothing was fallen back from");
    assert!(!l.path("usb/aao-data").exists());
}

#[test]
fn unwritable_portable_location_falls_back_to_the_profile() {
    let l = Layout::new();
    // A file where the folder should be: unwritable for every user, root included.
    fs::write(l.path("usb"), "").unwrap();
    let got = resolve(&l.appimage()).unwrap();
    assert_eq!(got.data_dir, l.path("profile/engine"));
    assert!(got.profile_fallback);

    fs::create_dir_all(l.path("app")).unwrap();
    fs::write(l.path("app/engine"), "").unwrap();
    let got = resolve(&l.windows()).unwrap();
    assert_eq!(got.data_dir, l.path("profile/engine"));
    assert_eq!(got.engine_dir, l.path("profile/engine"));
    assert!(got.profile_fallback && got.extract_engine);
}

#[test]
fn override_wins_and_must_be_usable() {
    let l = Layout::new();
    let chosen = l.path("chosen");
    let with = |value: &str| Environment { data_override: Some(value.into()), ..l.appimage() };

    assert_eq!(resolve(&with(chosen.to_str().unwrap())).unwrap().data_dir, chosen);
    assert_eq!(resolve(&with("")).unwrap().data_dir, l.path("usb/aao-data"));
    assert!(resolve(&with("relative/dir")).unwrap_err().to_string().contains("absolute"));

    fs::write(l.path("file"), "").unwrap();
    let error = resolve(&with(l.path("file").to_str().unwrap())).unwrap_err();
    assert!(error.to_string().contains("AAO_DATA_DIR"), "{error}");
}

#[test]
fn log_lines_give_earlier_data_folders_most_recent_first() {
    let l = Layout::new();
    fs::write(
        l.path("aao-offline-player.log"),
        "[2026-08-01][10:00:00][aao][INFO] Engine directory: C:\\old\\engine\r\n\
         [2026-08-01][10:00:00][aao][INFO] Data directory: C:\\old\\engine\r\n\
         [2026-08-02][10:00:00][aao][INFO] Data directory: D:\\new one\\engine\r\n\
         [2026-08-03][10:00:00][aao][INFO] Data directory: C:\\old\\engine\r\n",
    )
    .unwrap();
    fs::write(l.path("other.log"), "Data directory: /not/ours\n").unwrap();
    assert_eq!(
        logged_data_dirs(l.root.path()),
        vec![PathBuf::from("C:\\old\\engine"), PathBuf::from("D:\\new one\\engine")]
    );
    assert!(logged_data_dirs(&l.path("missing")).is_empty());
}

#[test]
fn a_new_folder_is_offered_the_last_library_until_it_answers() {
    let l = Layout::new();
    l.case("first", 1);
    let (first, second) = (l.path("first"), l.path("second"));
    let mut record = LibraryRecord::default();
    record.note_start(&first, &[]);
    assert_eq!(record.offer(&first, &[]), None);

    record.note_start(&second, &[]);
    assert_eq!(record.offer(&second, &[]), Some(first.clone()));
    // Downloading a case before answering keeps the offer.
    l.case("second", 2);
    record.note_start(&second, &[]);
    assert_eq!(record.offer(&second, &[]), Some(first.clone()));

    record.answer_offer(&second);
    record.note_start(&second, &[]);
    assert_eq!(record.offer(&second, &[]), None);
}

#[test]
fn a_folder_from_the_log_is_offered_when_the_record_is_new() {
    let l = Layout::new();
    l.case("old release", 7);
    let mut record = LibraryRecord::default();
    let others = [l.path("gone"), l.path("new"), l.path("old release")];
    record.note_start(&l.path("new"), &others);
    assert_eq!(record.offer(&l.path("new"), &others), Some(l.path("old release")));
}

#[test]
fn a_folder_that_already_has_a_library_is_never_offered_one() {
    let l = Layout::new();
    l.case("a", 1);
    l.case("b", 2);
    let mut record = LibraryRecord::default();
    record.note_start(&l.path("a"), &[]);
    record.note_start(&l.path("b"), &[]);
    assert_eq!(record.offer(&l.path("b"), &[]), None);
}

#[test]
fn record_round_trips_and_a_damaged_file_starts_empty() {
    let l = Layout::new();
    let file = l.path("profile/known_libraries.json");
    let mut record = LibraryRecord::default();
    record.note_start(&l.path("a"), &[]);
    record.save(&file).unwrap();
    assert_eq!(LibraryRecord::load(&file).libraries, vec![l.path("a")]);
    fs::write(&file, "{broken").unwrap();
    assert!(LibraryRecord::load(&file).libraries.is_empty());
}

#[test]
fn a_first_ever_folder_is_not_left_waiting_for_an_offer() {
    let l = Layout::new();
    let mut record = LibraryRecord::default();
    record.note_start(&l.path("first"), &[]);
    l.case("later", 1);
    record.note_start(&l.path("later"), &[]);
    record.note_start(&l.path("first"), &[]);
    assert_eq!(record.offer(&l.path("first"), &[]), None);
}
