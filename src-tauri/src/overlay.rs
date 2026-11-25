//! Local web server for the OBS overlay: `http://127.0.0.1:<port>/overlay/<profile-id>` serves the
//! overlay page, `/ws` streams chat events and settings to it.

use crate::AppState;
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::{Path, State};
use axum::http::{header, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::Router;
use rust_embed::RustEmbed;
use serde_json::json;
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

async fn ws(State(st): State<Arc<AppState>>, up: WebSocketUpgrade) -> Response {
    up.on_upgrade(move |sock| client(st, sock))
}

fn clients_changed(st: &AppState, delta: isize) {
    let n = if delta > 0 { st.overlay_clients.fetch_add(1, Ordering::SeqCst) + 1 } else { st.overlay_clients.fetch_sub(1, Ordering::SeqCst) - 1 };
    let _ = st.app.emit("overlay-clients", n);
}

async fn client(st: Arc<AppState>, mut sock: WebSocket) {
    clients_changed(&st, 1);
    let mut chat = st.tx.subscribe();
    let mut extra = st.overlay_tx.subscribe();
    let hello = json!({ "type": "settings", "settings": *st.settings.read() });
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
