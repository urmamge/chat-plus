//! Local web server for the OBS overlay: `http://127.0.0.1:<port>/overlay/<profile-id>` serves the
//! overlay page, `/ws` streams chat events and settings to it.

use crate::AppState;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use rust_embed::RustEmbed;
use serde_json::{json, Value};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::Emitter;

#[derive(RustEmbed)]
#[folder = "../dist"]
struct Dist;

pub const DEFAULT_PORT: u16 = 8787;

pub fn file(path: &str) -> Response {
    match Dist::get(path) {
        Some(f) => {
            let mime = mime_guess::from_path(path).first_or_octet_stream();
            ([(header::CONTENT_TYPE, mime.as_ref().to_string()), (header::CACHE_CONTROL, "no-cache".to_string())], f.data.into_owned()).into_response()
        }
        None => (StatusCode::NOT_FOUND, "Not found. Run `npm run build` so the overlay page exists.").into_response(),
    }
}

async fn page(Path(_id): Path<String>) -> Response {
    file("overlay.html")
}

async fn asset(Path(p): Path<String>) -> Response {
    file(&format!("assets/{p}"))
}

/// Whether a WebSocket request comes from one of Chat+'s own pages (the overlay, its preview in
/// Settings or the OBS dock), which are all served from this port. Any website can open a WebSocket
/// to 127.0.0.1, but browsers always send the page's Origin, so a site from anywhere else is turned
/// away. A request with no Origin isn't from a web page.
pub(crate) fn own_page(origin: Option<&HeaderValue>, port: u16) -> bool {
    match origin.map(|o| o.to_str()) {
        None => true,
        Some(Ok(o)) => o == format!("http://127.0.0.1:{port}") || o == format!("http://localhost:{port}"),
        Some(Err(_)) => false,
    }
}

/// `own_page` for a request to the running server.
pub(crate) fn from_own_page(st: &AppState, headers: &HeaderMap) -> bool {
    let port = *st.overlay_port.lock();
    port.is_some_and(|p| own_page(headers.get(header::ORIGIN), p))
}

async fn ws(State(st): State<Arc<AppState>>, headers: HeaderMap, up: WebSocketUpgrade) -> Response {
    if !from_own_page(&st, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    up.on_upgrade(move |sock| client(st, sock))
}

fn clients_changed(st: &AppState, delta: isize) {
    let n = if delta > 0 { st.overlay_clients.fetch_add(1, Ordering::SeqCst) + 1 } else { st.overlay_clients.fetch_sub(1, Ordering::SeqCst) - 1 };
    let _ = st.app.emit("overlay-clients", n);
}

/// The settings as the overlay gets them: without the Google app's client secret, which it has no
/// use for.
pub fn settings_event(settings: &Value) -> Value {
    let mut s = settings.clone();
    if let Some(s) = s.as_object_mut() {
        s.remove("accounts");
    }
    json!({ "type": "settings", "settings": s })
}

async fn client(st: Arc<AppState>, mut sock: WebSocket) {
    clients_changed(&st, 1);
    let mut chat = st.tx.subscribe();
    let mut extra = st.overlay_tx.subscribe();
    let hello = settings_event(&st.settings.read());
    let mut ok = sock.send(Message::text(hello.to_string())).await.is_ok();
    while ok {
        tokio::select! {
            ev = chat.recv() => match ev {
                Ok(ev) => ok = sock.send(Message::text(serde_json::to_string(&ev).unwrap_or_default())).await.is_ok(),
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
                Err(_) => ok = false,
            },
            m = extra.recv() => match m {
                Ok(v) => ok = sock.send(Message::text(v.to_string())).await.is_ok(),
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {}
                Err(_) => ok = false,
            },
            r = sock.recv() => if !matches!(r, Some(Ok(_))) { ok = false },
        }
    }
    clients_changed(&st, -1);
}

pub async fn serve(st: Arc<AppState>) {
    let port = st.settings.read()["overlayPort"].as_u64().map(|p| p as u16).unwrap_or(DEFAULT_PORT);
    let app = Router::new()
        .route("/overlay/{id}", get(page))
        .route("/assets/{*path}", get(asset))
        .route("/ws", get(ws))
        .merge(crate::obs::routes())
        .with_state(st.clone());
    match tokio::net::TcpListener::bind(("127.0.0.1", port)).await {
        Ok(l) => {
            *st.overlay_port.lock() = Some(port);
            let _ = axum::serve(l, app).await;
        }
        Err(e) => {
            // Chat+ and Stream Manager use the same port, so only one of them can run.
            let hint = if e.kind() == std::io::ErrorKind::AddrInUse { " (is Chat+ or Stream Manager already running?)" } else { "" };
            *st.overlay_error.lock() = Some(format!("Overlay server couldn't use port {port}: {e}{hint}"));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn allowed(origin: Option<&str>) -> bool {
        let value = origin.map(|o| HeaderValue::from_str(o).unwrap());
        own_page(value.as_ref(), 8787)
    }

    #[test]
    fn overlay_gets_no_accounts() {
        let sent = settings_event(&json!({ "accounts": { "youtubeClientSecret": "abc" }, "overlays": [], "overlayPort": 8787 }));
        assert_eq!(sent, json!({ "type": "settings", "settings": { "overlays": [], "overlayPort": 8787 } }));
    }

    #[test]
    fn own_pages_connect() {
        assert!(allowed(Some("http://127.0.0.1:8787")));
        assert!(allowed(Some("http://localhost:8787")));
        assert!(allowed(None));
    }

    #[test]
    fn other_pages_dont() {
        assert!(!allowed(Some("https://example.com")));
        assert!(!allowed(Some("http://127.0.0.1:8788")));
        assert!(!allowed(Some("http://127.0.0.1:8787.example.com")));
        assert!(!allowed(Some("https://127.0.0.1:8787")));
        assert!(!allowed(Some("null")));
        assert!(!allowed(Some("tauri://localhost")));
    }
}
