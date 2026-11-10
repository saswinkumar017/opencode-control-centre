fn main() {
    // The Windows icon resource is embedded from icons/icon.ico, but the
    // build script is not re-run when only the icon files change. Watching the
    // icon explicitly keeps the taskbar / Explorer icon in sync with the mark
    // in src/assets/logo.svg.
    println!("cargo:rerun-if-changed=icons/icon.ico");
    tauri_build::build()
}
