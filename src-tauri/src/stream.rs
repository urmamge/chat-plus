//! Stream Manager only (`--features stream`): the Stream screen. Reads and changes the signed-in
//! accounts' own stream info (title, category, tags) on Twitch and YouTube, and their viewer counts.
//!
//! YouTube streams started with a stream key still have a broadcast behind them: the live one, or
//! before going live the upcoming one YouTube will use. Title, description and category belong to
//! that broadcast's video, so they're changed with `videos.update` (50 API units; reading is 1-2).

use crate::{err, twitch, youtube, AppState, St};
use anyhow::{bail, Result};
use parking_lot::Mutex;
use reqwest::Method;
use serde_json::{json, Value};

/// YouTube's category list, fetched once.
static YT_CATEGORIES: Mutex<Option<Value>> = Mutex::new(None);

async fn twitch_info(st: &AppState) -> Result<Option<Value>> {
    let Some(me) = twitch::me(st).await else { return Ok(None) };
    let id = me.user_id.clone();
    let ch = twitch::helix(st, Method::GET, "channels", &[("broadcaster_id", id.clone())], None).await?;
    let c = &ch["data"][0];
    let s = twitch::helix(st, Method::GET, "streams", &[("user_id", id)], None).await?;
    let live = &s["data"][0];
    Ok(Some(json!({
        "login": me.login,
        "title": c["title"],
        "category": if c["game_id"].as_str().is_some_and(|g| !g.is_empty()) { json!({ "id": c["game_id"], "name": c["game_name"] }) } else { Value::Null },
        "tags": c["tags"],
        "live": !live.is_null(),
        "viewers": live["viewer_count"],
        "startedAt": live["started_at"],
    })))
}

/// The broadcast to edit: the live one, else the next upcoming one.
async fn youtube_broadcast(st: &AppState) -> Result<Option<(String, &'static str)>> {
    for status in ["active", "upcoming"] {
        let v = youtube::api(
            st,
            Method::GET,
            "liveBroadcasts",
            &[("part", "id,snippet"), ("broadcastStatus", status), ("broadcastType", "all"), ("maxResults", "25")],
            None,
        )
        .await?;
        let mut items: Vec<&Value> = v["items"].as_array().into_iter().flatten().collect();
        // Soonest first (RFC 3339 strings sort by time).
        items.sort_by_key(|b| b["snippet"]["scheduledStartTime"].as_str().unwrap_or("~").to_string());
        if let Some(id) = items.first().and_then(|b| b["id"].as_str()) {
            return Ok(Some((id.to_string(), status)));
        }
    }
    Ok(None)
}

async fn youtube_info(st: &AppState) -> Result<Option<Value>> {
    let Some(name) = st.youtube.auth.lock().await.as_ref().map(|a| a.name.clone()) else { return Ok(None) };
    let Some((id, status)) = youtube_broadcast(st).await? else {
        return Ok(Some(json!({ "name": name, "videoId": null })));
    };
    let v = youtube::api(st, Method::GET, "videos", &[("part", "snippet,liveStreamingDetails"), ("id", &id)], None).await?;
    let it = &v["items"][0];
    let sn = &it["snippet"];
    Ok(Some(json!({
        "name": name,
        "videoId": id,
        "status": status,
        "title": sn["title"],
        "description": sn["description"],
        "categoryId": sn["categoryId"],
        "live": status == "active",
        "viewers": it["liveStreamingDetails"]["concurrentViewers"].as_str().and_then(|n| n.parse::<u64>().ok()),
        "scheduledStart": it["liveStreamingDetails"]["scheduledStartTime"],
    })))
}

/// Each platform's part is `null` (not signed in), its info, or `{ "error": … }`, so one failing
/// doesn't hide the other.
fn part(r: Result<Option<Value>>) -> Value {
    match r {
        Ok(v) => v.unwrap_or(Value::Null),
        Err(e) => json!({ "error": e.to_string() }),
    }
}

#[tauri::command]
pub async fn stream_info(st: St<'_>) -> Result<Value, String> {
    let (t, y) = tokio::join!(twitch_info(&st), youtube_info(&st));
    Ok(json!({ "twitch": part(t), "youtube": part(y) }))
}

/// Just the viewer counts (cheap enough to poll each minute: Twitch is free, YouTube 1 unit).
#[tauri::command]
pub async fn stream_viewers(st: St<'_>, video_id: Option<String>) -> Result<Value, String> {
    let t = async {
        let Some(me) = twitch::me(&st).await else { return Value::Null };
        match twitch::helix(&st, Method::GET, "streams", &[("user_id", me.user_id)], None).await {
            Ok(s) => json!({ "live": !s["data"][0].is_null(), "viewers": s["data"][0]["viewer_count"] }),
            Err(_) => Value::Null,
        }
    };
    let y = async {
        let Some(id) = video_id.filter(|v| !v.is_empty()) else { return Value::Null };
        match youtube::api(&st, Method::GET, "videos", &[("part", "liveStreamingDetails"), ("id", &id)], None).await {
            Ok(v) => {
                let d = &v["items"][0]["liveStreamingDetails"];
                let live = d["actualStartTime"].is_string() && d["actualEndTime"].is_null();
                json!({ "live": live, "viewers": d["concurrentViewers"].as_str().and_then(|n| n.parse::<u64>().ok()) })
            }
            Err(_) => Value::Null,
        }
    };
    let (t, y) = tokio::join!(t, y);
    Ok(json!({ "twitch": t, "youtube": y }))
}

#[tauri::command]
pub async fn stream_set_twitch(st: St<'_>, title: String, category_id: Option<String>, tags: Vec<String>) -> Result<(), String> {
    let me = twitch::me(&st).await.ok_or("Sign in to Twitch first")?;
    let title = title.trim();
    if title.is_empty() {
        return Err("The Twitch title can't be empty".into());
    }
    if title.chars().count() > 140 {
        return Err("Twitch titles can be at most 140 characters".into());
    }
    // An empty game_id clears the category.
    let body = json!({ "title": title, "game_id": category_id.unwrap_or_default(), "tags": tags });
    twitch::helix(&st, Method::PATCH, "channels", &[("broadcaster_id", me.user_id)], Some(body)).await.map_err(err)?;
    Ok(())
}

async fn set_youtube(st: &AppState, video_id: &str, title: &str, description: &str, category_id: &str) -> Result<()> {
    let title = title.trim();
    if title.is_empty() {
        bail!("The YouTube title can't be empty");
    }
    if title.chars().count() > 100 {
        bail!("YouTube titles can be at most 100 characters");
    }
    if title.contains(['<', '>']) || description.contains(['<', '>']) {
        bail!("YouTube doesn't allow < or > in titles and descriptions");
    }
    // videos.update replaces the whole snippet, so start from the current one to keep its tags
    // and languages.
    let v = youtube::api(st, Method::GET, "videos", &[("part", "snippet"), ("id", video_id)], None).await?;
    let cur = &v["items"][0]["snippet"];
    if cur.is_null() {
        bail!("YouTube no longer has that stream, press Refresh");
    }
    let mut sn = json!({ "title": title, "description": description, "categoryId": if category_id.is_empty() { cur["categoryId"].clone() } else { json!(category_id) } });
    for k in ["tags", "defaultLanguage", "defaultAudioLanguage"] {
        if !cur[k].is_null() {
            sn[k] = cur[k].clone();
        }
    }
    youtube::api(st, Method::PUT, "videos", &[("part", "snippet")], Some(json!({ "id": video_id, "snippet": sn }))).await?;
    Ok(())
}

#[tauri::command]
pub async fn stream_set_youtube(st: St<'_>, video_id: String, title: String, description: String, category_id: String) -> Result<(), String> {
    set_youtube(&st, &video_id, &title, &description, &category_id).await.map_err(err)
}

#[tauri::command]
pub async fn twitch_categories(st: St<'_>, query: String) -> Result<Value, String> {
    let q = query.trim();
    if q.is_empty() {
        return Ok(json!([]));
    }
    let v = twitch::helix(&st, Method::GET, "search/categories", &[("query", q.to_string()), ("first", "10".into())], None).await.map_err(err)?;
    let out: Vec<Value> = v["data"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|c| json!({ "id": c["id"], "name": c["name"], "art": c["box_art_url"].as_str().map(|u| u.replace("{width}x{height}", "52x72")) }))
        .collect();
    Ok(json!(out))
}

#[tauri::command]
pub async fn youtube_categories(st: St<'_>) -> Result<Value, String> {
    if let Some(v) = YT_CATEGORIES.lock().clone() {
        return Ok(v);
    }
    let v = youtube::api(&st, Method::GET, "videoCategories", &[("part", "snippet"), ("regionCode", "GB"), ("hl", "en_GB")], None).await.map_err(err)?;
    let out: Vec<Value> = v["items"]
        .as_array()
        .into_iter()
        .flatten()
        .filter(|c| c["snippet"]["assignable"].as_bool() == Some(true))
        .map(|c| json!({ "id": c["id"], "title": c["snippet"]["title"] }))
        .collect();
    let out = json!(out);
    *YT_CATEGORIES.lock() = Some(out.clone());
    Ok(out)
}

// ---------------------------------------------------------------- window size and place

/// Bumped on every resize/move; a save only happens once the window has settled for a moment.
static CHANGES: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
const DEFAULT_SIZE: (f64, f64) = (560.0, 760.0);

/// Where the Stream window was last time: size and, if known, position (logical pixels).
fn saved(st: &AppState) -> Option<((f64, f64), Option<(f64, f64)>)> {
    let v: Value = serde_json::from_slice(&std::fs::read(st.config_dir.join("stream-window.json")).ok()?).ok()?;
    let (w, h) = (v["width"].as_f64()?, v["height"].as_f64()?);
    let size = if w >= 420.0 && h >= 400.0 { (w, h) } else { DEFAULT_SIZE };
    Some((size, v["x"].as_f64().zip(v["y"].as_f64())))
}

/// Screens as logical (x, y, width, height).
fn screens(app: &tauri::AppHandle) -> Vec<(f64, f64, f64, f64)> {
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let (p, sz, f) = (m.position(), m.size(), m.scale_factor());
            (p.x as f64 / f, p.y as f64 / f, sz.width as f64 / f, sz.height as f64 / f)
        })
        .collect()
}

/// Size and position for a new Stream window. `beside_main` (opened from the Chat+ screen): next
/// to the Chat+ window, on the right or, without room, the left. Otherwise (the app menu): where it
/// was last time, if that's still on a screen; else wherever the system puts it.
pub fn new_window_place(app: &tauri::AppHandle, beside_main: bool) -> ((f64, f64), Option<(f64, f64)>) {
    use tauri::Manager;
    let st = app.try_state::<std::sync::Arc<AppState>>();
    let (size, last) = st.as_ref().and_then(|st| saved(st)).unwrap_or((DEFAULT_SIZE, None));
    let (w, h) = size;
    let main = app.get_webview_window("main").filter(|m| m.is_visible().unwrap_or(false) && !m.is_minimized().unwrap_or(false));
    if let (true, Some(m)) = (beside_main, main) {
        if let (Ok(sf), Ok(pos), Ok(outer)) = (m.scale_factor(), m.outer_position(), m.outer_size()) {
            let (pos, outer) = (pos.to_logical::<f64>(sf), outer.to_logical::<f64>(sf));
            let (mut x, mut y) = (pos.x + outer.width, pos.y);
            if let Some(mon) = m.current_monitor().ok().flatten() {
                let f = mon.scale_factor();
                let (left, top) = (mon.position().x as f64 / f, mon.position().y as f64 / f);
                let (right, bottom) = (left + mon.size().width as f64 / f, top + mon.size().height as f64 / f);
                if x + w > right {
                    x = (pos.x - w).max(left);
                }
                if y + h > bottom {
                    y = (bottom - h).max(top);
                }
            }
            return (size, Some((x, y)));
        }
    }
    // A screen that has since been unplugged would put the window out of sight.
    let on_screen = |(x, y): (f64, f64)| screens(app).iter().any(|&(sx, sy, sw, sh)| x + 40.0 >= sx && x + 40.0 < sx + sw && y + 10.0 >= sy && y + 10.0 < sy + sh);
    (size, last.filter(|&p| on_screen(p)))
}

/// Remembers the Stream window's size and position (not while maximised or minimised) half a
/// second after it stops changing.
pub fn window_changed(st: &std::sync::Arc<AppState>, w: &tauri::Window) {
    use std::sync::atomic::Ordering;
    let n = CHANGES.fetch_add(1, Ordering::SeqCst) + 1;
    let (st, w) = (st.clone(), w.clone());
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        if CHANGES.load(Ordering::SeqCst) != n || w.is_maximized().unwrap_or(false) || w.is_minimized().unwrap_or(false) {
            return;
        }
        let (Ok(size), Ok(pos), Ok(sf)) = (w.inner_size(), w.outer_position(), w.scale_factor()) else { return };
        let (size, pos) = (size.to_logical::<f64>(sf), pos.to_logical::<f64>(sf));
        let v = json!({ "width": size.width.round(), "height": size.height.round(), "x": pos.x.round(), "y": pos.y.round() });
        let _ = std::fs::create_dir_all(&st.config_dir);
        let _ = std::fs::write(st.config_dir.join("stream-window.json"), v.to_string());
    });
}

// ---------------------------------------------------------------- presets

/// Saved stream setups ("MCSR ranked", …), kept in their own file so they never race with
/// settings saves from other windows.
#[tauri::command]
pub fn stream_presets(st: St) -> Value {
    std::fs::read(st.config_dir.join("stream-presets.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_else(|| json!([]))
}

#[tauri::command]
pub fn save_stream_presets(st: St, presets: Value) -> Result<(), String> {
    if !presets.is_array() {
        return Err("presets must be a list".into());
    }
    std::fs::create_dir_all(&st.config_dir).map_err(err)?;
    let path = st.config_dir.join("stream-presets.json");
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(&presets).map_err(err)?).map_err(err)?;
    std::fs::rename(&tmp, path).map_err(err)
}

/// First start of Stream Manager: copy Chat+'s settings (tabs, overlay, highlights) so it opens
/// the way Chat+ was set up. Chat+'s own files aren't changed, and logins are shared already
/// (same keyring entries).
pub fn import_chatplus_settings(config_dir: &std::path::Path) {
    let mine = config_dir.join("settings.json");
    if mine.exists() {
        return;
    }
    let Some(theirs) = config_dir.parent().map(|p| p.join("com.urmamge.chatplus").join("settings.json")) else { return };
    if theirs.exists() && std::fs::create_dir_all(config_dir).is_ok() {
        let _ = std::fs::copy(theirs, mine);
    }
}
