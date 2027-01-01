fn main() {
    println!("cargo:rerun-if-changed=src/mac.m");
    println!("cargo:rustc-link-lib=framework=UserNotifications");
    cc::Build::new()
        .file("src/mac.m")
        .flag("-fobjc-arc")
        .compile("mac");
    tauri_build::build();
}
