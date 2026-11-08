// Bakes the Twitch/Google client IDs from ../client-ids.txt (gitignored) into the app, so users
// just click "Sign in". Without the file, Chat+ asks for the user's own IDs in Settings instead.
fn main() {
    println!("cargo:rerun-if-changed=../client-ids.txt");
    let text = std::fs::read_to_string("../client-ids.txt").unwrap_or_default();
    let get = |label: &str| {
        text.lines()
            .find_map(|l| l.strip_prefix(label))
            .map(|v| v.trim_start_matches(':').trim().to_string())
            .unwrap_or_default()
    };
    println!("cargo:rustc-env=CHATPLUS_TWITCH_CLIENT_ID={}", get("Twitch Client ID"));
    println!("cargo:rustc-env=CHATPLUS_GOOGLE_CLIENT_ID={}", get("Google Client ID"));
    println!("cargo:rustc-env=CHATPLUS_GOOGLE_CLIENT_SECRET={}", get("Google Client secret"));
    tauri_build::build()
}
