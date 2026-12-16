//! Built-in updates from GitHub releases. Each release has a latest.json per app (see
//! release.yml) and the downloads are signed, so only builds from this repo's CI get installed.

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::{Updater, UpdaterExt};

fn updater(app: &AppHandle) -> tauri_plugin_updater::Result<Updater> {
    let mut b = app.updater_builder();
    // For trying updates out against a test server. Still has to be https and still has to be
    // signed with the release key, so it can't be used to slip anything else in.
    if let Some(url) = std::env::var("CHATPLUS_UPDATE_URL").ok().and_then(|u| u.parse().ok()) {
        b = b.endpoints(vec![url])?;
    }
    b.build()
}

/// Only the AppImage can replace itself on Linux. The .deb is owned by the package manager, so
/// it just gets told there's a new version.
fn can_install() -> bool {
    !cfg!(target_os = "linux") || std::env::var_os("APPIMAGE").is_some()
}

/// The newer version if there is one, or null.
#[tauri::command]
pub async fn check_update(app: AppHandle) -> Result<Value, String> {
    let update = updater(&app).map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())?;
    Ok(match update {
        Some(u) => json!({ "version": u.version, "canInstall": can_install() }),
        None => Value::Null,
    })
}

/// Downloads and installs the update, then restarts into it. On Windows the installer closes
/// the app itself. Sends "update-progress" (0-100) while it downloads.
#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    let Some(update) = updater(&app).map_err(|e| e.to_string())?.check().await.map_err(|e| e.to_string())? else {
        return Err("No update found any more".into());
    };
    let mut got = 0u64;
    let mut last = 0;
    update
        .download_and_install(
            |chunk, total| {
                got += chunk as u64;
                let pct = total.map(|t| (got * 100 / t.max(1)) as u32).unwrap_or(0);
                if pct != last {
                    last = pct;
                    let _ = app.emit("update-progress", pct);
                }
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    app.restart()
}
