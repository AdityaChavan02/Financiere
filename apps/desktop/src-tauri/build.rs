fn main() {
    // The installer carries an optional per-person licence in resources/license (see scripts/release.mjs). The folder
    // must exist for the bundle config to resolve, so make it when it is missing: a fresh checkout still builds.
    let dir = std::path::Path::new("resources").join("license");
    if !dir.exists() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(dir.join("README.txt"), "No licence is bundled in this build.\n");
    }
    tauri_build::build()
}
