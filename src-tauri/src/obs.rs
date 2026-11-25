//! Chat+ as an OBS dock: OBS → Docks → Custom Browser Docks → `http://127.0.0.1:<port>/obs`.
//!
//! `/obs` serves the normal Chat+ interface (obs.html) with a small shim in place of Tauri's IPC:
//! the page's commands and events travel over the `/obs-ws` WebSocket to this running Chat+, which
//! runs them with the same command functions the window uses. So the dock behaves like the main
//! window (same tabs, settings, accounts) without a second copy of Chat+.

use crate::AppState;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::response::Response;
use axum::routing::get;
use axum::Router;
use serde::de::DeserializeOwned;
use serde_json::{json, Value};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, OnceLock};
use tauri::{Emitter, Listener, Manager};
use tokio::sync::{broadcast, mpsc};

/// Events the interface listens to; each is forwarded to every OBS dock.
const EVENTS: &[&str] = &[
    "chat", "accounts-changed", "settings-changed", "pinned", "overlay-clients",
    "chatters-request", "chatter-mention", "chatters-show", "settings-page",
];

static EVENTS_TX: OnceLock<broadcast::Sender<String>> = OnceLock::new();
static NEXT_ID: AtomicUsize = AtomicUsize::new(1);
/// Open OBS docks.
pub static CLIENTS: AtomicUsize = AtomicUsize::new(0);

/// Starts forwarding app events to OBS docks. Call once at startup.
pub fn init(app: &tauri::AppHandle) {
    let tx = EVENTS_TX.get_or_init(|| broadcast::channel(4096).0).clone();
    for &name in EVENTS {
        let tx = tx.clone();
        let quoted = serde_json::to_string(name).unwrap_or_default();
        app.listen_any(name, move |e| {
            let _ = tx.send(format!("{{\"event\":{quoted},\"payload\":{}}}", e.payload()));
        });
    }
}

pub fn routes() -> Router<Arc<AppState>> {
    Router::new()
        .route("/obs", get(|| async { crate::overlay::file("obs.html") }))
        .route("/icon.svg", get(|| async { crate::overlay::file("icon.svg") }))
        .route("/obs-ws", get(ws))
}

async fn ws(State(st): State<Arc<AppState>>, up: WebSocketUpgrade) -> Response {
    up.on_upgrade(move |sock| client(st, sock))
}

async fn client(st: Arc<AppState>, mut sock: WebSocket) {
    let label = format!("obs-{}", NEXT_ID.fetch_add(1, Ordering::SeqCst));
    CLIENTS.fetch_add(1, Ordering::SeqCst);
    let Some(tx) = EVENTS_TX.get() else { return };
    let mut events = tx.subscribe();
    let (reply_tx, mut replies) = mpsc::unbounded_channel::<String>();
    loop {
        tokio::select! {
            ev = events.recv() => match ev {
                Ok(m) => if sock.send(Message::text(m)).await.is_err() { break },
                Err(broadcast::error::RecvError::Lagged(_)) => {}
                Err(_) => break,
            },
            Some(r) = replies.recv() => if sock.send(Message::text(r)).await.is_err() { break },
            m = sock.recv() => match m {
                Some(Ok(Message::Text(t))) => {
                    let Ok(req) = serde_json::from_str::<Value>(&t) else { continue };
                    let (st, label, reply_tx) = (st.clone(), label.clone(), reply_tx.clone());
                    // Each call runs on its own so a slow one (a login) doesn't hold up chat.
                    tauri::async_runtime::spawn(async move {
                        let id = req["id"].clone();
                        let cmd = req["cmd"].as_str().unwrap_or_default().to_string();
                        let out = match call(&st, &label, &cmd, &req["args"]).await {
                            Ok(v) => json!({ "id": id, "ok": v }),
                            Err(e) => json!({ "id": id, "err": e }),
                        };
                        let _ = reply_tx.send(out.to_string());
                    });
                }
                Some(Ok(_)) => {}
                _ => break,
            },
        }
    }
    CLIENTS.fetch_sub(1, Ordering::SeqCst);
    crate::forget_window(&st, &label);
}

/// An argument by its camelCase name (as the page sends it); missing → null (fine for Option).
fn arg<T: DeserializeOwned>(args: &Value, name: &str) -> Result<T, String> {
    serde_json::from_value(args.get(name).cloned().unwrap_or(Value::Null)).map_err(|e| format!("{name}: {e}"))
}

fn val<T: serde::Serialize>(r: Result<T, String>) -> Result<Value, String> {
    r.map(|v| serde_json::to_value(v).unwrap_or(Value::Null))
}

async fn call(st: &Arc<AppState>, label: &str, cmd: &str, a: &Value) -> Result<Value, String> {
    let s = || -> St<'_> { st.app.state::<Arc<AppState>>() };
    use crate::*;
    match cmd {
        "get_settings" => Ok(get_settings(s())),
        "save_settings" => val(save_settings(s(), arg(a, "settings")?)),
        "sync_channels" => {
            sync_channels_for(st, label, arg(a, "keys")?);
            Ok(Value::Null)
        }
        "get_accounts" => get_accounts(s()).await,
        "builtin_clients" => Ok(builtin_clients()),
        "twitch_login" => twitch_login(s(), arg(a, "clientId")?).await,
        "youtube_login" => val(youtube_login(s()).await),
        "logout" => val(logout(s(), arg(a, "platform")?).await),
        "send_message" => val(send_message(s(), arg(a, "channel")?, arg(a, "text")?, arg(a, "replyTo")?, arg(a, "replyAuthor")?).await),
        "mod_action" => val(
            mod_action(s(), arg(a, "channel")?, arg(a, "action")?, arg(a, "userId")?, arg(a, "messageId")?, arg(a, "messageText")?, arg(a, "seconds")?).await,
        ),
        "user_info" => user_info(s(), arg(a, "channel")?, arg(a, "userId")?).await,
        "emote_names" => val(Ok(emote_names(s(), arg(a, "channel")?))),
        "pin_message" => {
            pin_message(s(), arg(a, "msg")?);
            Ok(Value::Null)
        }
        "set_chat_mode" => val(set_chat_mode(s(), arg(a, "channel")?, arg(a, "mode")?, arg(a, "value")?).await),
        "chat_modes" => Ok(chat_modes(s(), arg(a, "channel")?)),
        "chatters" => chatters(s(), arg(a, "channel")?).await,
        "twitch_needs_relogin" => val(twitch_needs_relogin(s()).await),
        "overlay_info" => Ok(overlay_info(s())),
        "open_logs" => {
            open_logs(s());
            Ok(Value::Null)
        }
        // Settings and the chatter list open as normal Chat+ windows.
        "open_window" => {
            open_window(&st.app, &arg::<String>(a, "kind")?, arg(a, "page")?, arg(a, "keys")?, arg(a, "title")?);
            Ok(Value::Null)
        }
        "plugin:event|emit" | "plugin:event|emit_to" => {
            let event: String = arg(a, "event")?;
            st.app.emit(&event, a.get("payload").cloned().unwrap_or(Value::Null)).map_err(err)?;
            Ok(Value::Null)
        }
        "plugin:opener|open_url" => {
            let url: String = arg(a, "url")?;
            if url.starts_with("https://") || url.starts_with("http://") {
                st.app.opener().open_url(url, None::<&str>).map_err(err)?;
            }
            Ok(Value::Null)
        }
        "show_window" => {
            show_window(s(), arg(a, "kind")?);
            Ok(Value::Null)
        }
        #[cfg(feature = "stream")]
        "stream_info" => stream::stream_info(s()).await,
        #[cfg(feature = "stream")]
        "stream_viewers" => stream::stream_viewers(s(), arg(a, "videoId")?).await,
        #[cfg(feature = "stream")]
        "stream_set_twitch" => val(stream::stream_set_twitch(s(), arg(a, "title")?, arg(a, "categoryId")?, arg(a, "tags")?).await),
        #[cfg(feature = "stream")]
        "stream_set_youtube" => val(stream::stream_set_youtube(s(), arg(a, "videoId")?, arg(a, "title")?, arg(a, "description")?, arg(a, "categoryId")?).await),
        #[cfg(feature = "stream")]
        "twitch_categories" => stream::twitch_categories(s(), arg(a, "query")?).await,
        #[cfg(feature = "stream")]
        "youtube_categories" => stream::youtube_categories(s()).await,
        #[cfg(feature = "stream")]
        "stream_presets" => Ok(stream::stream_presets(s())),
        #[cfg(feature = "stream")]
        "save_stream_presets" => val(stream::save_stream_presets(s(), arg(a, "presets")?)),
        // Window-only calls (always on top, sizes) mean nothing inside OBS.
        _ => Ok(Value::Null),
    }
}

fn open_window(app: &tauri::AppHandle, kind: &str, page: Option<String>, keys: Option<Vec<String>>, title: Option<String>) {
    let (label, url, title, w, h) = match kind {
        "settings" => {
            if let Some(win) = app.get_webview_window("settings") {
                let _ = win.unminimize();
                let _ = win.set_focus();
                if let Some(p) = page {
                    let _ = app.emit("settings-page", p);
                }
                return;
            }
            let hash = page.map(|p| format!("settings/{p}")).unwrap_or_else(|| "settings".into());
            ("settings", format!("index.html#{hash}"), "Chat+ Settings".to_string(), 980.0, 780.0)
        }
        "chatters" => {
            let keys = keys.unwrap_or_default();
            let title = title.unwrap_or_else(|| "Chatters".into());
            if let Some(win) = app.get_webview_window("chatters") {
                let _ = app.emit("chatters-show", json!({ "keys": keys, "title": title }));
                let _ = win.set_focus();
                return;
            }
            let k = serde_json::to_string(&keys).unwrap_or_default();
            let enc: String = url_escape(&k);
            ("chatters", format!("index.html#chatters/{enc}"), title, 260.0, 700.0)
        }
        _ => return,
    };
    let app = app.clone();
    // Windows must be built off the async runtime's worker on some platforms.
    let _ = app.clone().run_on_main_thread(move || {
        if let Err(e) = tauri::WebviewWindowBuilder::new(&app, label, tauri::WebviewUrl::App(url.into()))
            .title(title)
            .inner_size(w, h)
            .min_inner_size(200.0, 260.0)
            .build()
        {
            eprintln!("couldn't open the {label} window: {e}");
        }
    });
}

/// Same as JS encodeURIComponent for the characters a JSON key list can contain.
fn url_escape(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'!' | b'~' | b'*' | b'\'' | b'(' | b')' => out.push(b as char),
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}
