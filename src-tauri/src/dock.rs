//! Docked chats for other apps (the media player). An app connects to a local TCP port
//! (written to `<local data dir>/dock-port`) and sends one JSON object per line:
//!
//! - `{"op":"hello","hwnd":123}`: the app's window. Docked chats are owned by it, so they stay
//!   above it, hide when it's minimised and go away with it.
//! - `{"op":"open","id":"1","channel":"twitch:xqc","rect":[x,y,w,h],"visible":true}`: show a chat
//!   at that place (physical screen pixels). Sent again whenever the place changes.
//! - `{"op":"close","id":"1"}`
//!
//! Anything else closes the connection. A website can connect to this port too, but its requests
//! always start with a line of HTTP.
//!
//! Chat+ greets each connection with `{"op":"welcome"}` and sends `{"op":"closed","id":"1"}`
//! when someone closes a docked chat from inside it.
//! Every chat of a connection closes when the connection does. One Chat+ serves all of them:
//! starting Chat+ with `--dock` while it's already running just hands over to that copy.

use crate::AppState;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;

#[derive(Default)]
pub struct Dock {
    conns: Mutex<HashMap<u64, Conn>>,
    next: AtomicU64,
    /// Ever had a connection (a `--dock` start with none quits after a while).
    pub used: std::sync::atomic::AtomicBool,
}

struct Conn {
    owner: isize,
    out: mpsc::UnboundedSender<String>,
    /// Chat id from the app → (window label, channel key).
    chats: HashMap<String, (String, String)>,
}

impl Dock {
    pub fn connected(&self) -> bool {
        !self.conns.lock().is_empty()
    }
}

/// Debug: `CHATPLUS_DOCK_LOG=<file>` logs what docking does.
fn trace(msg: impl AsRef<str>) {
    if let Some(p) = std::env::var_os("CHATPLUS_DOCK_LOG") {
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(p) {
            use std::io::Write;
            let _ = writeln!(f, "{} {}", chrono::Local::now().format("%H:%M:%S%.3f"), msg.as_ref());
        }
    }
}

pub fn is_dock_label(label: &str) -> bool {
    label.starts_with("dock-")
}

pub async fn serve(st: Arc<AppState>) {
    let listener = match tokio::net::TcpListener::bind(("127.0.0.1", 0)).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("dock: can't listen: {e}");
            return;
        }
    };
    let port = listener.local_addr().map(|a| a.port()).unwrap_or(0);
    if let Ok(dir) = st.app.path().app_local_data_dir() {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(dir.join("dock-port"), port.to_string());
    }
    loop {
        let Ok((sock, _)) = listener.accept().await else { continue };
        st.dock.used.store(true, Ordering::SeqCst);
        tauri::async_runtime::spawn(client(st.clone(), sock));
    }
}

async fn client(st: Arc<AppState>, sock: tokio::net::TcpStream) {
    let id = st.dock.next.fetch_add(1, Ordering::SeqCst);
    let (rd, mut wr) = sock.into_split();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    // Lets the app tell it reached Chat+ (and not something else that took an old port).
    let _ = tx.send(json!({ "op": "welcome" }).to_string());
    st.dock.conns.lock().insert(id, Conn { owner: 0, out: tx, chats: HashMap::new() });
    let writer = tauri::async_runtime::spawn(async move {
        while let Some(line) = rx.recv().await {
            if wr.write_all(format!("{line}\n").as_bytes()).await.is_err() {
                break;
            }
        }
    });
    let mut lines = BufReader::new(rd).lines();
    while let Ok(Some(line)) = lines.next_line().await {
        trace(format!("conn {id} <- {line}"));
        let Ok(v) = serde_json::from_str::<Value>(&line) else { break };
        handle(&st, id, &v);
    }
    trace(format!("conn {id} closed"));
    writer.abort();
    let gone = st.dock.conns.lock().remove(&id);
    if let Some(c) = gone {
        for (label, _) in c.chats.into_values() {
            destroy(&st, &label);
        }
    }
    maybe_exit(&st);
}

fn handle(st: &Arc<AppState>, conn: u64, v: &Value) {
    match v["op"].as_str() {
        Some("hello") => {
            if let Some(c) = st.dock.conns.lock().get_mut(&conn) {
                c.owner = v["hwnd"].as_i64().unwrap_or(0) as isize;
            }
        }
        Some("open") => {
            let (Some(id), Some(channel)) = (v["id"].as_str(), v["channel"].as_str()) else { return };
            let r: Vec<i32> = v["rect"].as_array().map(|a| a.iter().map(|x| x.as_f64().unwrap_or(0.0).round() as i32).collect()).unwrap_or_default();
            let Some(&[x, y, w, h]) = r.get(..4).map(|s| <&[i32; 4]>::try_from(s).unwrap()) else { return };
            let visible = v["visible"].as_bool().unwrap_or(true);
            open(st, conn, id, channel, [x, y, w.max(1), h.max(1)], visible);
        }
        Some("close") => {
            let Some(id) = v["id"].as_str() else { return };
            let gone = st.dock.conns.lock().get_mut(&conn).and_then(|c| c.chats.remove(id));
            if let Some((label, _)) = gone {
                destroy(st, &label);
            }
        }
        _ => {}
    }
}

fn open(st: &Arc<AppState>, conn: u64, id: &str, channel: &str, rect: [i32; 4], visible: bool) {
    let (owner, existing) = {
        let conns = st.dock.conns.lock();
        let Some(c) = conns.get(&conn) else { return };
        (c.owner, c.chats.get(id).cloned())
    };
    if let Some((label, ch)) = &existing {
        if ch == channel {
            if let Some(w) = st.app.get_webview_window(label) {
                place(&w, rect, visible);
            }
            return;
        }
        destroy(st, label); // the stream changed: a fresh chat for the new channel
    }
    let n = st.dock.next.fetch_add(1, Ordering::SeqCst);
    let label = format!("dock-{conn}-{n}");
    let url = WebviewUrl::App(format!("index.html#dock/{}", encode(channel)).into());
    let mut b = WebviewWindowBuilder::new(&st.app, &label, url)
        .title("Chat+")
        .decorations(false)
        .shadow(false)
        .skip_taskbar(true)
        // GTK ignores set_size on a non-resizable window (it stayed 800x600 on Linux); there are
        // no decorations, so it still can't be resized by hand.
        .resizable(cfg!(not(windows)))
        .focused(false)
        .visible(false);
    #[cfg(windows)]
    if owner != 0 {
        b = b.owner_raw(windows::Win32::Foundation::HWND(owner as *mut std::ffi::c_void));
    }
    #[cfg(not(windows))]
    {
        let [x, y, width, height] = rect;
        b = b.position(x as f64, y as f64).inner_size(width as f64, height as f64);
    }
    trace(format!("conn {conn} build {label} for {id} {channel} (had {existing:?})"));
    match b.build() {
        Ok(w) => {
            #[cfg(target_os = "linux")]
            set_owner(&w, owner);
            place(&w, rect, visible);
            if let Some(c) = st.dock.conns.lock().get_mut(&conn) {
                c.chats.insert(id.to_string(), (label, channel.to_string()));
            }
        }
        Err(e) => eprintln!("dock: couldn't open {channel}: {e}"),
    }
}

/// Moves/sizes the chat and shows or hides it, without taking focus from the player.
fn place(w: &tauri::WebviewWindow, [x, y, width, height]: [i32; 4], visible: bool) {
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::*;
        let Ok(hwnd) = w.hwnd() else { return };
        let show = if visible { SWP_SHOWWINDOW } else { SWP_HIDEWINDOW };
        unsafe {
            let _ = SetWindowPos(hwnd, None, x, y, width, height, SWP_NOACTIVATE | SWP_NOZORDER | SWP_NOOWNERZORDER | show);
        }
    }
    #[cfg(not(windows))]
    {
        let _ = w.set_position(tauri::PhysicalPosition::new(x, y));
        let _ = w.set_size(tauri::PhysicalSize::new(width as u32, height as u32));
        let _ = if visible { w.show() } else { w.hide() };
    }
}

/// Linux (X11): the media player sends its X11 window id as `hwnd`. Making the chat transient
/// for it is the X11 version of a Windows owned window: KWin keeps the chat above the player
/// and minimises it with it.
#[cfg(target_os = "linux")]
fn set_owner(w: &tauri::WebviewWindow, owner: isize) {
    if owner == 0 {
        return;
    }
    let w2 = w.clone();
    let _ = w.run_on_main_thread(move || {
        use gtk::prelude::*;
        let Ok(gw) = w2.gtk_window() else { return };
        gw.realize();
        let Some(gdk_win) = gw.window() else { return };
        let Ok(xd) = gdk_win.display().downcast::<gdkx11::X11Display>() else { return };
        let foreign = gdkx11::X11Window::foreign_new_for_display(&xd, owner as std::os::raw::c_ulong);
        gdk_win.set_transient_for(foreign.upcast_ref::<gtk::gdk::Window>());
        trace(format!("owner set to x11 window {owner}"));
    });
}

fn destroy(st: &AppState, label: &str) {
    trace(format!("destroy {label}"));
    if let Some(w) = st.app.get_webview_window(label) {
        let _ = w.destroy();
    }
    crate::forget_window(st, label);
}

/// A docked chat's own close button: close it and tell the app, so its button turns off.
pub fn close_from_chat(st: &Arc<AppState>, label: &str) {
    for c in st.dock.conns.lock().values_mut() {
        if let Some(id) = c.chats.iter().find(|(_, (l, _))| l == label).map(|(id, _)| id.clone()) {
            c.chats.remove(&id);
            let _ = c.out.send(json!({ "op": "closed", "id": id }).to_string());
            break;
        }
    }
    destroy(st, label);
}

/// A Chat+ that only runs for docked chats quits once nothing uses it.
pub fn maybe_exit(st: &AppState) {
    let busy = !st.dock.conns.lock().is_empty()
        || crate::obs::CLIENTS.load(std::sync::atomic::Ordering::SeqCst) > 0
        || st.app.webview_windows().keys().any(|l| !is_dock_label(l));
    let docks = st.app.webview_windows().keys().any(|l| is_dock_label(l));
    if !busy && !docks {
        st.app.exit(0);
    }
}

fn encode(s: &str) -> String {
    s.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'@' | b':' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}
