mod dock;
mod emotes;
mod eventsub;
mod model;
mod obs;
mod overlay;
mod secrets;
#[cfg(feature = "stream")]
mod stream;
mod twitch;
mod update;
mod youtube;

use model::{ChatEvent, ChatMessage};
use parking_lot::{Mutex, RwLock};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::AtomicUsize;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::broadcast;

pub struct AppState {
    pub app: AppHandle,
    pub http: reqwest::Client,
    pub tx: broadcast::Sender<ChatEvent>,
    /// Overlay-only messages (settings changes, pinned message)
    pub overlay_tx: broadcast::Sender<Value>,
    pub emotes: emotes::Emotes,
    pub settings: RwLock<Value>,
    pub twitch: twitch::Twitch,
    pub youtube: youtube::YouTube,
    pub joined: Mutex<HashSet<String>>,
    /// Channels each window wants open (window label → channel keys); `joined` is their union.
    wants: Mutex<HashMap<String, HashSet<String>>>,
    pub dock: dock::Dock,
    yt_tasks: Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>>,
    pub overlay_clients: AtomicUsize,
    pub overlay_port: Mutex<Option<u16>>,
    pub overlay_error: Mutex<Option<String>>,
    pinned: Mutex<Value>,
    pub(crate) config_dir: PathBuf,
    logs_dir: PathBuf,
}

impl AppState {
    pub fn emit(&self, ev: ChatEvent) {
        let _ = self.tx.send(ev);
    }
    fn settings_path(&self) -> PathBuf {
        self.config_dir.join("settings.json")
    }
}

pub(crate) type St<'a> = State<'a, Arc<AppState>>;

pub(crate) fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

// ---------------------------------------------------------------- commands

#[tauri::command]
fn get_settings(st: St) -> Value {
    st.settings.read().clone()
}

#[tauri::command]
fn save_settings(st: St, settings: Value) -> Result<(), String> {
    std::fs::create_dir_all(&st.config_dir).map_err(err)?;
    let tmp = st.settings_path().with_extension("tmp");
    std::fs::write(&tmp, serde_json::to_vec_pretty(&settings).map_err(err)?).map_err(err)?;
    std::fs::rename(&tmp, st.settings_path()).map_err(err)?;
    *st.settings.write() = settings.clone();
    let _ = st.overlay_tx.send(json!({ "type": "settings", "settings": settings }));
    let _ = st.app.emit("settings-changed", settings);
    Ok(())
}

/// Sets the channels this window shows (e.g. "twitch:urmamge", "youtube:@urmamge"). Chat+ stays
/// in every channel some window (main or docked) still wants.
#[tauri::command]
fn sync_channels(st: St, window: tauri::WebviewWindow, keys: Vec<String>) {
    sync_channels_for(&st, window.label(), keys);
}

/// `label` is a window, or an OBS dock ("obs-<n>").
pub(crate) fn sync_channels_for(st: &AppState, label: &str, keys: Vec<String>) {
    let want: HashSet<String> = keys.into_iter().map(|k| k.trim().to_string()).filter(|k| !k.is_empty()).collect();
    st.wants.lock().insert(label.to_string(), want);
    reconcile(st);
}

/// A window is gone: stop wanting its channels.
pub fn forget_window(st: &AppState, label: &str) {
    if st.wants.lock().remove(label).is_some() {
        reconcile(st);
    }
}

fn reconcile(st: &AppState) {
    let want: HashSet<String> = st.wants.lock().values().flatten().cloned().collect();
    let mut joined = st.joined.lock();
    for k in joined.difference(&want).cloned().collect::<Vec<_>>() {
        if let Some(c) = k.strip_prefix("twitch:") {
            let _ = st.twitch.irc.send(twitch::IrcCmd::Part(c.to_string()));
        } else if let Some(h) = st.yt_tasks.lock().remove(&k) {
            h.abort();
            st.youtube.live.write().remove(&k);
        }
        joined.remove(&k);
    }
    for k in want {
        if joined.contains(&k) {
            continue;
        }
        if let Some(c) = k.strip_prefix("twitch:") {
            let _ = st.twitch.irc.send(twitch::IrcCmd::Join(c.to_lowercase()));
        } else if let Some(t) = k.strip_prefix("youtube:") {
            let me = st.app.state::<Arc<AppState>>().inner().clone();
            let h = tauri::async_runtime::spawn(youtube::watch(me, k.clone(), t.to_string()));
            st.yt_tasks.lock().insert(k.clone(), h);
        } else {
            continue;
        }
        joined.insert(k);
    }
}

/// The close button of a docked chat (in the media player).
#[tauri::command]
fn dock_close(st: St, window: tauri::WebviewWindow) {
    dock::close_from_chat(st.inner(), window.label());
}

#[tauri::command]
async fn get_accounts(st: St<'_>) -> Result<Value, String> {
    let t = st.twitch.auth.lock().await.as_ref().map(|a| a.login.clone());
    let y = st.youtube.auth.lock().await.as_ref().map(|a| a.name.clone());
    Ok(json!({ "twitch": t, "youtube": y, "saveError": secrets::save_error() }))
}

/// Client IDs built into this copy of Chat+ (from client-ids.txt at build time).
pub const TWITCH_CLIENT_ID: &str = env!("CHATPLUS_TWITCH_CLIENT_ID");
pub const GOOGLE_CLIENT_ID: &str = env!("CHATPLUS_GOOGLE_CLIENT_ID");
pub const GOOGLE_CLIENT_SECRET: &str = env!("CHATPLUS_GOOGLE_CLIENT_SECRET");

#[tauri::command]
fn builtin_clients() -> Value {
    json!({ "twitch": !TWITCH_CLIENT_ID.is_empty(), "youtube": !GOOGLE_CLIENT_ID.is_empty() && !GOOGLE_CLIENT_SECRET.is_empty() })
}

#[tauri::command]
async fn twitch_login(st: St<'_>, client_id: Option<String>) -> Result<Value, String> {
    let own = client_id.map(|c| c.trim().to_string()).filter(|c| !c.is_empty());
    let client_id = own.unwrap_or_else(|| TWITCH_CLIENT_ID.to_string());
    if client_id.is_empty() {
        return Err("Paste your Twitch Client ID above first.".into());
    }
    let out = twitch::login_start(st.inner().clone(), client_id).await.map_err(err)?;
    if let Some(uri) = out["uri"].as_str() {
        let _ = open_external(uri);
    }
    Ok(out)
}

#[tauri::command]
async fn youtube_login(st: St<'_>) -> Result<(), String> {
    youtube::login(st.inner().clone()).await.map_err(err)?;
    // Only on success: the Accounts page redraws on this, which would wipe the error text.
    let _ = st.app.emit("accounts-changed", ());
    Ok(())
}

#[tauri::command]
async fn logout(st: St<'_>, platform: String) -> Result<(), String> {
    match platform.as_str() {
        "twitch" => *st.twitch.auth.lock().await = None,
        "youtube" => *st.youtube.auth.lock().await = None,
        _ => return Err("unknown platform".into()),
    }
    secrets::delete(&platform);
    let _ = st.app.emit("accounts-changed", ());
    Ok(())
}

#[tauri::command]
async fn send_message(st: St<'_>, channel: String, text: String, reply_to: Option<String>, reply_author: Option<String>) -> Result<(), String> {
    let (platform, name) = channel.split_once(':').ok_or("bad channel")?;
    match platform {
        "twitch" => twitch::send(&st, name, &text, reply_to).await.map_err(err),
        "youtube" => {
            // YouTube has no threaded replies; mention the person instead.
            let text = match reply_author {
                Some(a) if !text.starts_with('@') => format!("@{} {text}", a.trim_start_matches('@')),
                _ => text,
            };
            youtube::send(&st, &channel, &text).await.map_err(err)
        }
        _ => Err(format!("Sending to {platform} isn't supported yet")),
    }
}

#[tauri::command]
#[allow(clippy::too_many_arguments)]
async fn mod_action(st: St<'_>, channel: String, action: String, user_id: String, message_id: Option<String>, message_text: Option<String>, seconds: Option<u64>) -> Result<(), String> {
    let (platform, name) = channel.split_once(':').ok_or("bad channel")?;
    match platform {
        "twitch" => twitch::moderate(&st, name, &action, &user_id, message_id.as_deref(), seconds).await.map_err(err),
        "youtube" => youtube::moderate(&st, &channel, &action, &user_id, message_text.as_deref(), seconds).await.map_err(err),
        _ => Err(format!("{platform} isn't supported yet")),
    }
}

#[tauri::command]
async fn user_info(st: St<'_>, channel: String, user_id: String) -> Result<Value, String> {
    if channel.starts_with("twitch:") {
        twitch::user_info(&st, &user_id).await.map_err(err)
    } else {
        Ok(json!({}))
    }
}

#[tauri::command]
fn emote_names(st: St, channel: String) -> Vec<String> {
    match channel.strip_prefix("twitch:") {
        Some(c) => {
            let room = st.twitch.rooms.read().get(c).cloned();
            st.emotes.names(room.as_deref())
        }
        None => vec![],
    }
}

#[tauri::command]
async fn set_chat_mode(st: St<'_>, channel: String, mode: String, value: Value) -> Result<(), String> {
    let name = channel.strip_prefix("twitch:").ok_or("Chat modes are Twitch only")?;
    twitch::set_mode(&st, name, &mode, &value).await.map_err(err)
}

#[tauri::command]
fn chat_modes(st: St, channel: String) -> Value {
    channel.strip_prefix("twitch:").and_then(|c| twitch::modes_of(&st, c)).map(|m| json!(m)).unwrap_or(Value::Null)
}

#[tauri::command]
async fn twitch_needs_relogin(st: St<'_>) -> Result<bool, String> {
    Ok(twitch::needs_relogin(&st).await)
}

#[tauri::command]
async fn chatters(st: St<'_>, channel: String) -> Result<Value, String> {
    let name = channel.strip_prefix("twitch:").ok_or("Only Twitch has a chatter list")?;
    twitch::chatters(&st, name).await.map_err(err)
}

#[tauri::command]
fn pin_message(st: St, msg: Value) {
    *st.pinned.lock() = msg.clone();
    let _ = st.overlay_tx.send(json!({ "type": "pin", "msg": msg }));
    let _ = st.app.emit("pinned", msg);
}

#[tauri::command]
fn overlay_info(st: St) -> Value {
    json!({
        "port": *st.overlay_port.lock(),
        "error": *st.overlay_error.lock(),
        "clients": st.overlay_clients.load(std::sync::atomic::Ordering::SeqCst),
        "pinned": *st.pinned.lock(),
    })
}

/// Brings up the Chat+ screen ("main") or, in Stream Manager, the Stream screen ("stream").
/// Async on purpose: a plain command runs on the main thread, and a window built from there
/// never paints on Windows (WebView2 needs that thread free while it starts up).
#[tauri::command]
async fn show_window(st: St<'_>, kind: String) -> Result<(), String> {
    match kind.as_str() {
        "main" => show_main(&st.app),
        #[cfg(feature = "stream")]
        // From the Chat+ screen's title bar.
        "stream" => show_stream(&st.app, true),
        _ => {}
    }
    Ok(())
}

#[tauri::command]
fn open_logs(st: St) {
    let _ = std::fs::create_dir_all(&st.logs_dir);
    let _ = open_external(&st.logs_dir.to_string_lossy());
}

/// Links in chat and in Settings. Only web links, nothing local.
#[tauri::command]
fn open_link(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err("not a web link".into());
    }
    open_external(&url)
}

/// Opens a link or folder in the user's browser or file manager.
///
/// Inside the AppImage, LD_LIBRARY_PATH (and a few GTK/XDG paths) point at the libraries bundled
/// with Chat+. xdg-open hands those on, so e.g. Dolphin picks up the AppImage's older liblzma and
/// won't start. Anything under the AppImage's folder is taken back out first.
pub(crate) fn open_external(target: &str) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    if let Some(appdir) = std::env::var_os("APPDIR") {
        let appdir = appdir.to_string_lossy().into_owned();
        let mut cmd = std::process::Command::new("xdg-open");
        cmd.arg(target)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null());
        for (k, v) in std::env::vars_os() {
            let v = v.to_string_lossy();
            if !v.contains(&appdir) {
                continue;
            }
            let kept: Vec<&str> = v.split(':').filter(|p| !p.is_empty() && !p.starts_with(&appdir)).collect();
            if kept.is_empty() {
                cmd.env_remove(&k);
            } else {
                cmd.env(&k, kept.join(":"));
            }
        }
        let mut child = cmd.spawn().map_err(err)?;
        std::thread::spawn(move || child.wait());
        return Ok(());
    }
    tauri_plugin_opener::open_url(target, None::<&str>).map_err(err)
}

// ---------------------------------------------------------------- background tasks

/// Forwards chat events to the windows and writes chat logs.
async fn fanout(st: Arc<AppState>) {
    let mut rx = st.tx.subscribe();
    let mut files: HashMap<String, (String, std::fs::File)> = HashMap::new();
    loop {
        let ev = match rx.recv().await {
            Ok(ev) => ev,
            Err(broadcast::error::RecvError::Lagged(_)) => continue,
            Err(_) => return,
        };
        let _ = st.app.emit("chat", &ev);
        let ChatEvent::Message { msg } = &ev else { continue };
        if msg.history || st.settings.read()["general"]["logging"].as_bool() != Some(true) {
            continue;
        }
        log_line(&st, &mut files, msg);
    }
}

fn log_line(st: &AppState, files: &mut HashMap<String, (String, std::fs::File)>, m: &ChatMessage) {
    let now = chrono::Local::now();
    let day = now.format("%Y-%m-%d").to_string();
    let safe: String = m.channel.chars().map(|c| if c.is_alphanumeric() || c == '-' || c == '_' || c == '@' { c } else { '_' }).collect();
    let stale = files.get(&m.channel).is_none_or(|(d, _)| *d != day);
    if stale {
        let dir = st.logs_dir.join(&safe);
        let _ = std::fs::create_dir_all(&dir);
        let Ok(f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join(format!("{day}.log"))) else { return };
        files.insert(m.channel.clone(), (day, f));
    }
    if let Some((_, f)) = files.get_mut(&m.channel) {
        let who = if m.author.display.is_empty() { "*".to_string() } else { m.author.display.clone() };
        let ev = m.event_text.as_deref().map(|e| format!("[{e}] ")).unwrap_or_default();
        let _ = writeln!(f, "[{}] {who}: {ev}{}", now.format("%H:%M:%S"), m.text);
    }
}

/// Shows the main window, creating it the first time (Chat+ started for docked chats has none).
fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    if let Some(cfg) = app.config().app.windows.iter().find(|w| w.label == "main") {
        match tauri::WebviewWindowBuilder::from_config(app, cfg).and_then(|b| b.build()) {
            Ok(w) => {
                fit_on_screen(&w);
                #[cfg(windows)]
                forward_ctrl_w(&w);
            }
            Err(e) => eprintln!("couldn't open the main window: {e}"),
        }
    }
}

/// Ctrl+W (close the chat or tab) never reaches the page on Windows: WebView2 keeps it. Catch it
/// before WebView2 sees it and hand it to the page as a "ctrl-w" event instead.
#[cfg(windows)]
fn forward_ctrl_w(w: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::AcceleratorKeyPressedEventHandler;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VIRTUAL_KEY, VK_CONTROL, VK_MENU, VK_SHIFT};
    let win = w.clone();
    let _ = w.with_webview(move |wv| unsafe {
        let handler = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let (mut kind, mut key) = (COREWEBVIEW2_KEY_EVENT_KIND::default(), 0u32);
            args.KeyEventKind(&mut kind)?;
            args.VirtualKey(&mut key)?;
            let held = |k: VIRTUAL_KEY| GetKeyState(k.0 as i32) < 0;
            if kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN && key == u32::from(b'W') && held(VK_CONTROL) && !held(VK_SHIFT) && !held(VK_MENU) {
                args.SetHandled(true)?;
                let _ = win.emit_to(win.label(), "ctrl-w", ());
            }
            Ok(())
        }));
        let mut token = 0i64;
        let _ = wv.controller().add_AcceleratorKeyPressed(&handler, &mut token);
    });
}

/// The main window starts 800 tall, which on a 768 or 800 px screen puts the message box and
/// status bar under the taskbar. Shrink it to the screen's free area and keep the top on screen.
fn fit_on_screen(w: &tauri::WebviewWindow) {
    let (Ok(Some(mon)), Ok(size), Ok(pos)) = (w.current_monitor(), w.outer_size(), w.outer_position()) else { return };
    let area = mon.work_area();
    if size.height <= area.size.height {
        return;
    }
    let _ = w.set_size(tauri::PhysicalSize::new(size.width, area.size.height));
    let _ = w.set_position(tauri::PhysicalPosition::new(pos.x, area.position.y));
}

/// The Stream screen (Stream Manager only), a window of its own. `beside_main`: opened from the
/// Chat+ screen, so a new window goes next to it; otherwise it goes where it was last time.
#[cfg(feature = "stream")]
fn show_stream(app: &AppHandle, beside_main: bool) {
    if let Some(w) = app.get_webview_window("stream") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        return;
    }
    let ((w, h), pos) = stream::new_window_place(app, beside_main);
    let mut b = tauri::WebviewWindowBuilder::new(app, "stream", tauri::WebviewUrl::App("index.html#stream".into()))
        .title("Stream")
        // Own title bar, like the Chat+ screen.
        .decorations(false)
        .inner_size(w, h)
        .min_inner_size(420.0, 400.0);
    if let Some((x, y)) = pos {
        b = b.position(x, y);
    }
    if let Err(e) = b.build() {
        eprintln!("couldn't open the stream window: {e}");
    }
}

/// What a normal start (or a second start handing over) opens. Stream Manager opens the Stream
/// screen, or the Chat+ screen with `--chat` (its "Chat+" menu entry); Chat+ opens Chat+.
fn show_start(app: &AppHandle, argv: &[String]) {
    #[cfg(feature = "stream")]
    if !argv.iter().any(|a| a == "--chat") {
        return show_stream(app, false);
    }
    let _ = argv;
    show_main(app);
}

/// The command list, plus Stream Manager's own commands in that build.
macro_rules! handlers {
    ($($extra:path),* $(,)?) => {
        tauri::generate_handler![
            get_settings,
            save_settings,
            sync_channels,
            get_accounts,
            twitch_login,
            builtin_clients,
            youtube_login,
            logout,
            send_message,
            mod_action,
            user_info,
            emote_names,
            pin_message,
            set_chat_mode,
            chat_modes,
            chatters,
            twitch_needs_relogin,
            update::check_update,
            update::install_update,
            overlay_info,
            open_logs,
            open_link,
            dock_close,
            show_window,
            $($extra),*
        ]
    };
}

#[cfg(feature = "stream")]
macro_rules! all_handlers {
    () => {
        handlers![
            stream::stream_info,
            stream::stream_viewers,
            stream::stream_set_twitch,
            stream::stream_set_youtube,
            stream::twitch_categories,
            stream::youtube_categories,
            stream::stream_presets,
            stream::save_stream_presets,
        ]
    };
}
#[cfg(not(feature = "stream"))]
macro_rules! all_handlers {
    () => {
        handlers![]
    };
}

pub fn run() {
    // Wayland doesn't let an app keep its window on top (the pin button) or place a window
    // (docked chats beside the media player); under XWayland both work, so use X11 on Linux.
    #[cfg(target_os = "linux")]
    if std::env::var_os("GDK_BACKEND").is_none() {
        // Safe: nothing else is running yet.
        unsafe { std::env::set_var("GDK_BACKEND", "x11") };
    }
    // WebKitGTK's DMA-BUF renderer can't get GBM buffers on NVIDIA under X11 ("Failed to
    // create GBM buffer"), which leaves every window blank.
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        unsafe { std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1") };
    }
    let dock_only = std::env::args().any(|a| a == "--dock");
    // Started by OBS (the Chat+ OBS plugin): run in the background for the OBS dock, no window.
    let obs_only = std::env::args().any(|a| a == "--obs");
    tauri::Builder::default()
        // A second start hands over to the running Chat+: `--dock` (from the media player) needs
        // nothing more, a normal start brings up the main window.
        .plugin(tauri_plugin_single_instance::init(|app, argv, _| {
            if !argv.iter().any(|a| a == "--dock" || a == "--obs") {
                show_start(app, &argv);
            }
        }))
        // Starting with the computer opens the Chat+ screen in both apps.
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            if cfg!(feature = "stream") { Some(vec!["--chat"]) } else { None },
        ))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(move |app| {
            let config_dir = app.path().app_config_dir()?;
            #[cfg(feature = "stream")]
            stream::import_chatplus_settings(&config_dir);
            let logs_dir = app.path().app_data_dir()?.join("logs");
            let settings = std::fs::read(config_dir.join("settings.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
            let (twitch, irc_rx) = twitch::Twitch::new();
            let st = Arc::new(AppState {
                app: app.handle().clone(),
                http: reqwest::Client::builder().gzip(true).timeout(std::time::Duration::from_secs(20)).build()?,
                tx: broadcast::channel(4096).0,
                overlay_tx: broadcast::channel(64).0,
                emotes: emotes::Emotes::default(),
                settings: RwLock::new(settings),
                twitch,
                youtube: youtube::YouTube::new(),
                joined: Mutex::new(HashSet::new()),
                wants: Mutex::new(HashMap::new()),
                dock: dock::Dock::default(),
                yt_tasks: Mutex::new(HashMap::new()),
                overlay_clients: AtomicUsize::new(0),
                overlay_port: Mutex::new(None),
                overlay_error: Mutex::new(None),
                pinned: Mutex::new(Value::Null),
                config_dir,
                logs_dir,
            });
            app.manage(st.clone());
            let rt = tauri::async_runtime::handle();
            rt.spawn(fanout(st.clone()));
            rt.spawn(twitch::irc_task(st.clone(), irc_rx));
            rt.spawn(twitch::viewer_task(st.clone()));
            rt.spawn(eventsub::task(st.clone()));
            rt.spawn(youtube::viewer_task(st.clone()));
            rt.spawn(overlay::serve(st.clone()));
            rt.spawn(dock::serve(st.clone()));
            obs::init(app.handle());
            if obs_only {
                // OBS's dock connects to the server; the OBS plugin closes Chat+ with OBS.
            } else if dock_only {
                // Started by the media player: if it never connects, don't linger.
                let s3 = st.clone();
                rt.spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_secs(30)).await;
                    if !s3.dock.used.load(std::sync::atomic::Ordering::SeqCst) {
                        dock::maybe_exit(&s3);
                    }
                });
            } else {
                show_start(app.handle(), &std::env::args().collect::<Vec<_>>());
            }
            let s2 = st.clone();
            rt.spawn(async move {
                s2.emotes.load_global(&s2.http).await;
                twitch::after_login(&s2).await;
            });
            Ok(())
        })
        .invoke_handler(all_handlers!())
        .on_window_event(|w, ev| {
            #[cfg(feature = "stream")]
            if matches!(ev, tauri::WindowEvent::Resized(_) | tauri::WindowEvent::Moved(_)) && w.label() == "stream" {
                if let Some(st) = w.app_handle().try_state::<Arc<AppState>>() {
                    stream::window_changed(st.inner(), w);
                }
            }
            if let tauri::WindowEvent::Destroyed = ev {
                if let Some(st) = w.app_handle().try_state::<Arc<AppState>>() {
                    forget_window(&st, w.label());
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("error while starting")
        .run(|app, ev| {
            // Closing the last window normally quits, but not while the media player still
            // has docked chats coming and going.
            if let tauri::RunEvent::ExitRequested { code: None, api, .. } = ev {
                let obs = obs::CLIENTS.load(std::sync::atomic::Ordering::SeqCst) > 0 || std::env::args().any(|a| a == "--obs");
                if obs || app.try_state::<Arc<AppState>>().is_some_and(|st| st.dock.connected()) {
                    api.prevent_exit();
                }
            }
        });
}

