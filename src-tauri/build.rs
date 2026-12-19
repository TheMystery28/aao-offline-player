use std::path::{Path, PathBuf};

fn main() {
    tauri_build::build();
    generate_engine_embed();
}

/// Build a Rust file that embeds every static engine file with `include_bytes!`.
///
/// On Android, Tauri's `app.fs().read()` corrupts binary data when it reads from
/// APK assets. To avoid that, the engine files get embedded straight into the
/// binary at compile time and extracted to the writable directory on first launch.
/// This function also writes engine_files.txt for backward compatibility.
fn generate_engine_embed() {
    let manifest_dir = std::env::var("CARGO_MANIFEST_DIR").unwrap();
    let engine_dir = PathBuf::from(&manifest_dir)
        .parent()
        .unwrap()
        .join("engine");

    let out_dir = std::env::var("OUT_DIR").unwrap();
    let out_path = PathBuf::from(&out_dir);

    if !engine_dir.exists() {
        // The engine dir may be missing in CI, so write empty files
        std::fs::write(out_path.join("engine_files.txt"), "").unwrap();
        let version = engine_version(&[], &engine_dir);
        std::fs::write(
            out_path.join("engine_embed.rs"),
            format!(
                "pub static EMBEDDED_ENGINE_VERSION: &str = \"{}\";\npub static EMBEDDED_ENGINE_FILES: &[(&str, &[u8])] = &[];\n",
                version
            ),
        )
        .unwrap();
        return;
    }

    let mut files = Vec::new();
    collect_engine_files(&engine_dir, &engine_dir, &mut files);
    files.sort(); // keep the output deterministic

    // Write the text manifest, kept for reference and debugging
    std::fs::write(out_path.join("engine_files.txt"), files.join("\n")).unwrap();

    // Build a Rust file with an include_bytes! entry for every engine file.
    // The paths are absolute, taken from the engine directory, so include_bytes!
    // resolves them no matter where OUT_DIR sits.
    let engine_dir_str = engine_dir.to_str().unwrap().replace('\\', "/");
    let version = engine_version(&files, &engine_dir);
    let mut rust_code = String::new();
    rust_code.push_str(&format!(
        "pub static EMBEDDED_ENGINE_VERSION: &str = \"{}\";\n",
        version
    ));
    rust_code.push_str("pub static EMBEDDED_ENGINE_FILES: &[(&str, &[u8])] = &[\n");
    for file in &files {
        rust_code.push_str(&format!(
            "    (\"{}\", include_bytes!(\"{}/{}\")),\n",
            file, engine_dir_str, file
        ));
    }
    rust_code.push_str("];\n");

    std::fs::write(out_path.join("engine_embed.rs"), rust_code).unwrap();

    // Rebuild whenever a static engine file changes
    println!("cargo:rerun-if-changed=../engine/player.html");
    println!("cargo:rerun-if-changed=../engine/bridge.js");
    println!("cargo:rerun-if-changed=../engine/localstorage_bridge.html");
    println!("cargo:rerun-if-changed=../engine/localstorage_migrate.html");
    println!("cargo:rerun-if-changed=../engine/Javascript");
    println!("cargo:rerun-if-changed=../engine/CSS");
    println!("cargo:rerun-if-changed=../engine/Languages");
    println!("cargo:rerun-if-changed=../engine/img");
}

fn engine_version(files: &[String], engine_dir: &Path) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for file in files {
        for byte in file.as_bytes() {
            hash ^= *byte as u64;
            hash = hash.wrapping_mul(0x100000001b3);
        }
        hash ^= 0xff;
        hash = hash.wrapping_mul(0x100000001b3);
        let data = std::fs::read(engine_dir.join(file)).unwrap();
        for byte in data {
            hash ^= byte as u64;
            hash = hash.wrapping_mul(0x100000001b3);
        }
        hash ^= 0xfe;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}", hash)
}

/// Walk the engine tree recursively and collect file paths, skipping runtime data directories.
fn collect_engine_files(base: &Path, dir: &Path, files: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        let relative = path.strip_prefix(base).unwrap();
        let name = relative.to_str().unwrap().replace('\\', "/");

        // Ignore runtime data, dev-only directories, and config files
        if name == "case"
            || name.starts_with("case/")
            || name == "defaults"
            || name.starts_with("defaults/")
            || name == "assets"
            || name.starts_with("assets/")
            || name == "tests"
            || name.starts_with("tests/")
            || name == "config.json"
            || name == "collections.json"
            || name == "saves_backup.json"
            || name == "dedup_index.redb"
            || name == ".server_port"
            || name == "plugins"
            || name.starts_with("plugins/")
            || name == "plugins_examples"
            || name.starts_with("plugins_examples/")
        {
            continue;
        }

        if path.is_file() {
            files.push(name);
        } else if path.is_dir() {
            collect_engine_files(base, &path, files);
        }
    }
}
