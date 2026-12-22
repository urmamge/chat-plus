//! Twitch: anonymous IRC for reading (no account needed), Helix + device-code login for
//! sending and moderation.

use crate::model::*;
use crate::{secrets, AppState};
use anyhow::{anyhow, bail, Result};
use futures_util::{SinkExt, StreamExt};
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::Duration;
use tauri::Emitter;
use tokio::sync::mpsc;
use tokio_tungstenite::tungstenite::Message;

/// The read scopes after chatters are for the activity feed (eventsub.rs).
#[cfg(not(feature = "stream"))]
const SCOPES: &str = "user:read:chat user:write:chat moderator:manage:banned_users moderator:manage:chat_messages channel:manage:moderators channel:manage:vips moderator:manage:chat_settings moderator:read:chatters moderator:read:followers channel:read:redemptions bits:read channel:read:hype_train moderator:read:shoutouts channel:read:charity";
/// Stream Manager also edits the stream's title, category and tags.
#[cfg(feature = "stream")]
const SCOPES: &str = "user:read:chat user:write:chat moderator:manage:banned_users moderator:manage:chat_messages channel:manage:moderators channel:manage:vips moderator:manage:chat_settings moderator:read:chatters moderator:read:followers channel:read:redemptions bits:read channel:read:hype_train moderator:read:shoutouts channel:read:charity channel:manage:broadcast";

pub enum IrcCmd {
    Join(String),
    Part(String),
}

#[derive(Clone, Serialize, Deserialize)]
pub struct TwitchAuth {
    pub client_id: String,
    pub access: String,
    pub refresh: String,
    pub user_id: String,
    pub login: String,
}

pub struct Twitch {
    pub irc: mpsc::UnboundedSender<IrcCmd>,
    /// channel login -> room (broadcaster) id
    pub rooms: RwLock<HashMap<String, String>>,
    pub auth: tokio::sync::Mutex<Option<TwitchAuth>>,
    /// channel login -> current chat modes
    pub modes: RwLock<HashMap<String, RoomModes>>,
}

impl Twitch {
    pub fn new() -> (Self, mpsc::UnboundedReceiver<IrcCmd>) {
        let (tx, rx) = mpsc::unbounded_channel();
        let auth = secrets::load::<TwitchAuth>("twitch");
        (Twitch { irc: tx, rooms: RwLock::new(HashMap::new()), auth: tokio::sync::Mutex::new(auth), modes: RwLock::new(HashMap::new()) }, rx)
    }
}

pub fn key(login: &str) -> String {
    format!("twitch:{login}")
}

// ---------------------------------------------------------------- IRC parsing

struct Irc<'a> {
    tags: HashMap<&'a str, String>,
    prefix: Option<&'a str>,
    cmd: &'a str,
    params: Vec<&'a str>,
    trailing: Option<&'a str>,
}

fn unescape_tag(v: &str) -> String {
    let mut out = String::with_capacity(v.len());
    let mut it = v.chars();
    while let Some(c) = it.next() {
        if c == '\\' {
            match it.next() {
                Some('s') => out.push(' '),
                Some(':') => out.push(';'),
                Some('\\') => out.push('\\'),
                Some('r') => out.push('\r'),
                Some('n') => out.push('\n'),
                Some(o) => out.push(o),
                None => {}
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn parse(mut line: &str) -> Option<Irc<'_>> {
    let mut tags = HashMap::new();
    if let Some(rest) = line.strip_prefix('@') {
        let (t, r) = rest.split_once(' ')?;
        for kv in t.split(';') {
            let (k, v) = kv.split_once('=').unwrap_or((kv, ""));
            tags.insert(k, unescape_tag(v));
        }
        line = r;
    }
    let mut prefix = None;
    if let Some(rest) = line.strip_prefix(':') {
        let (p, r) = rest.split_once(' ')?;
        prefix = Some(p);
        line = r;
    }
    let (head, trailing) = match line.split_once(" :") {
        Some((h, t)) => (h, Some(t)),
        None => (line, None),
    };
    let mut parts = head.split(' ').filter(|s| !s.is_empty());
    let cmd = parts.next()?;
    let mut params: Vec<&str> = parts.collect();
    // IRC allows a one-word last parameter without the ':' (recent-messages sends "PRIVMSG #chan hello").
    let trailing = match trailing {
        Some(t) => Some(t),
        None if params.len() >= 2 => params.pop(),
        None => None,
    };
    Some(Irc { tags, prefix, cmd, params, trailing })
}

fn tag<'a>(m: &'a Irc, k: &str) -> Option<&'a str> {
    m.tags.get(k).map(|s| s.as_str()).filter(|s| !s.is_empty())
}

fn build_fragments(st: &AppState, room: Option<&str>, text: &str, emotes_tag: Option<&str>) -> Vec<Fragment> {
    let mut ranges: Vec<(usize, usize, String)> = Vec::new();
    if let Some(e) = emotes_tag {
        for part in e.split('/') {
            let Some((id, spans)) = part.split_once(':') else { continue };
            for span in spans.split(',') {
                if let Some((a, b)) = span.split_once('-') {
                    if let (Ok(a), Ok(b)) = (a.parse(), b.parse()) {
                        ranges.push((a, b, id.to_string()));
                    }
                }
            }
        }
    }
    ranges.sort_by_key(|r| r.0);
    let chars: Vec<char> = text.chars().collect();
    let mut out = Vec::new();
    let mut cur = 0;
    for (a, b, id) in ranges {
        if a < cur || b < a || b >= chars.len() {
            continue;
        }
        let before: String = chars[cur..a].iter().collect();
        st.emotes.tokenize(room, &before, &mut out, true);
        let name: String = chars[a..=b].iter().collect();
        out.push(Fragment::Emote {
            name,
            url: format!("https://static-cdn.jtvnw.net/emoticons/v2/{id}/default/dark/2.0"),
            provider: "twitch".into(),
        });
        cur = b + 1;
    }
    let rest: String = chars[cur.min(chars.len())..].iter().collect();
    st.emotes.tokenize(room, &rest, &mut out, true);
    out
}

fn author(st: &AppState, m: &Irc, room: Option<&str>) -> Author {
    let login = tag(m, "login")
        .map(str::to_string)
        .or_else(|| m.prefix.and_then(|p| p.split('!').next()).map(str::to_string))
        .unwrap_or_default();
    let mut a = Author {
        id: tag(m, "user-id").unwrap_or_default().to_string(),
        display: tag(m, "display-name").map(str::to_string).unwrap_or_else(|| login.clone()),
        login,
        color: tag(m, "color").map(str::to_string),
        ..Default::default()
    };
    for b in tag(m, "badges").unwrap_or_default().split(',').filter(|s| !s.is_empty()) {
        let (set, ver) = b.split_once('/').unwrap_or((b, "1"));
        match set {
            "moderator" => a.is_mod = true,
            "broadcaster" => {
                a.is_broadcaster = true;
                a.is_mod = true
            }
            _ => {}
        }
        a.badges.push(st.emotes.twitch_badge(room, set, ver));
    }
    a
}

fn handle_line(st: &Arc<AppState>, line: &str, history: bool) {
    let Some(m) = parse(line) else { return };
    let channel = m.params.first().map(|c| c.trim_start_matches('#').to_string()).unwrap_or_default();
    let ckey = key(&channel);
    let room = tag(&m, "room-id").map(str::to_string);
    if let Some(r) = &room {
        if !st.twitch.rooms.read().contains_key(&channel) {
            st.twitch.rooms.write().insert(channel.clone(), r.clone());
        }
        ensure_room_assets(st, r);
    }
    let room = room.as_deref();
    match m.cmd {
        "PRIVMSG" => {
            let raw = m.trailing.unwrap_or_default();
            let (text, action) = match raw.strip_prefix("\u{1}ACTION ") {
                Some(t) => (t.trim_end_matches('\u{1}'), true),
                None => (raw, false),
            };
            let mut fragments = build_fragments(st, room, text, tag(&m, "emotes"));
            let reply_to = tag(&m, "reply-parent-msg-id").map(|id| ReplyInfo {
                id: id.to_string(),
                author: tag(&m, "reply-parent-display-name").unwrap_or_default().to_string(),
                text: tag(&m, "reply-parent-msg-body").unwrap_or_default().to_string(),
            });
            // Twitch prefixes replies with "@name " - the reply header already shows it.
            if let Some(parent) = tag(&m, "reply-parent-user-login") {
                if let (true, Some(Fragment::Mention { text })) = (fragments.len() > 1, fragments.first()) {
                    if text.trim_start_matches('@').eq_ignore_ascii_case(parent) {
                        fragments.remove(0);
                        if let Some(Fragment::Text { text }) = fragments.first_mut() {
                            *text = text.trim_start().to_string();
                        }
                    }
                }
            }
            let bits = tag(&m, "bits").and_then(|b| b.parse::<u64>().ok());
            let msg = ChatMessage {
                id: tag(&m, "id").unwrap_or_default().to_string(),
                platform: Platform::Twitch,
                channel: ckey,
                ts: tag(&m, "tmi-sent-ts").and_then(|t| t.parse().ok()).unwrap_or_else(|| chrono::Utc::now().timestamp_millis()),
                author: author(st, &m, room),
                fragments,
                text: text.to_string(),
                kind: if bits.is_some() { MsgKind::Paid } else { MsgKind::Chat },
                action,
                first_msg: tag(&m, "first-msg") == Some("1"),
                event_text: bits.map(|b| format!("Cheered {b} bits")),
                reply_to,
                history,
            };
            st.emit(ChatEvent::Message { msg });
        }
        "USERNOTICE" => {
            let text = m.trailing.unwrap_or_default();
            let kind = match tag(&m, "msg-id").unwrap_or_default() {
                "sub" | "resub" | "subgift" | "submysterygift" | "giftpaidupgrade" | "primepaidupgrade" | "anongiftpaidupgrade"
                | "standardpayforward" | "communitypayforward" => MsgKind::Sub,
                "raid" => MsgKind::Raid,
                "announcement" => MsgKind::Announcement,
                _ => MsgKind::System,
            };
            let msg = ChatMessage {
                id: tag(&m, "id").unwrap_or_default().to_string(),
                platform: Platform::Twitch,
                channel: ckey,
                ts: tag(&m, "tmi-sent-ts").and_then(|t| t.parse().ok()).unwrap_or_else(|| chrono::Utc::now().timestamp_millis()),
                author: author(st, &m, room),
                fragments: build_fragments(st, room, text, tag(&m, "emotes")),
                text: text.to_string(),
                kind,
                action: false,
                first_msg: false,
                event_text: tag(&m, "system-msg").map(str::to_string),
                reply_to: None,
                history,
            };
            st.emit(ChatEvent::Message { msg });
        }
        "CLEARMSG" => {
            if let Some(id) = tag(&m, "target-msg-id") {
                st.emit(ChatEvent::Delete { channel: ckey, id: id.to_string() });
            }
        }
        "CLEARCHAT" if !history => match tag(&m, "target-user-id") {
            Some(uid) => st.emit(ChatEvent::ClearUser { channel: ckey, user_id: uid.to_string() }),
            None => st.emit(ChatEvent::ClearChat { channel: ckey }),
        },
        "ROOMSTATE" => {
            if !history {
                // ROOMSTATE sends every mode on join, then only the ones that changed.
                let modes = {
                    let mut all = st.twitch.modes.write();
                    let md = all.entry(channel.clone()).or_default();
                    if let Some(v) = tag(&m, "emote-only") { md.emote_only = v == "1"; }
                    if let Some(v) = tag(&m, "subs-only") { md.subs_only = v == "1"; }
                    if let Some(v) = tag(&m, "r9k") { md.unique = v == "1"; }
                    if let Some(v) = tag(&m, "slow").and_then(|v| v.parse().ok()) { md.slow = v; }
                    if let Some(v) = tag(&m, "followers-only").and_then(|v| v.parse().ok()) { md.followers = v; }
                    md.clone()
                };
                st.emit(ChatEvent::Modes { channel: ckey.clone(), modes });
            }
            st.emit(status(&ckey, "connected", None, None))
        }
        "NOTICE" if !history => {
            if let Some(t) = m.trailing {
                st.emit(ChatEvent::Message { msg: ChatMessage::system(Platform::Twitch, &ckey, t) });
            }
        }
        _ => {}
    }
}

fn ensure_room_assets(st: &Arc<AppState>, room: &str) {
    if !st.emotes.has_channel(room) {
        let st2 = st.clone();
        let r = room.to_string();
        // Marks itself loading synchronously inside load_channel's first line, but that runs
        // in the task; guard against a burst of duplicate spawns here too.
        st.emotes.mark_loading(room);
        tokio::spawn(async move { st2.emotes.load_channel(&st2.http, &r).await });
    }
    if !st.emotes.has_channel_badges(room) {
        let st2 = st.clone();
        let r = room.to_string();
        tokio::spawn(async move {
            if let Ok(v) = helix(&st2, reqwest::Method::GET, "chat/badges", &[("broadcaster_id", r.clone())], None).await {
                st2.emotes.set_channel_badges(&r, &v);
            }
        });
    }
}

async fn load_history(st: Arc<AppState>, channel: String) {
    let url = format!("https://recent-messages.robotty.de/api/v2/recent-messages/{channel}?limit=150");
    let Ok(r) = st.http.get(&url).send().await else { return };
    let Ok(v) = r.json::<Value>().await else { return };
    let lines: Vec<String> = v["messages"].as_array().into_iter().flatten().filter_map(|l| l.as_str().map(String::from)).collect();
        // Load the channel's emotes and badges first so history renders with them.
    if me(&st).await.is_some() && !st.emotes.has_global_badges() {
        after_login(&st).await;
    }
    if let Some(room) = lines.iter().find_map(|l| parse(l).and_then(|m| tag(&m, "room-id").map(String::from))) {
        if !st.emotes.has_channel(&room) {
            st.emotes.load_channel(&st.http, &room).await;
        }
        if me(&st).await.is_some() && !st.emotes.has_channel_badges(&room) {
            if let Ok(v) = helix(&st, reqwest::Method::GET, "chat/badges", &[("broadcaster_id", room.clone())], None).await {
                st.emotes.set_channel_badges(&room, &v);
            }
        }
    }
    for l in lines {
        handle_line(&st, &l, true);
    }
}

pub async fn irc_task(st: Arc<AppState>, mut rx: mpsc::UnboundedReceiver<IrcCmd>) {
    let mut joined: HashSet<String> = HashSet::new();
    let mut backoff = 1u64;
    loop {
        if let Ok((ws, _)) = tokio_tungstenite::connect_async("wss://irc-ws.chat.twitch.tv:443").await {
            backoff = 1;
            let (mut w, mut r) = ws.split();
            let nick = format!("justinfan{}", 10000 + rand::random::<u32>() % 89999);
            let hello = ["CAP REQ :twitch.tv/tags twitch.tv/commands".to_string(), "PASS SCHMOOPIIE".into(), format!("NICK {nick}")];
            let mut ok = true;
            for l in hello {
                ok &= w.send(Message::text(l)).await.is_ok();
            }
            for c in &joined {
                ok &= w.send(Message::text(format!("JOIN #{c}"))).await.is_ok();
            }
            let mut ping = tokio::time::interval(Duration::from_secs(60));
            ping.tick().await;
            while ok {
                tokio::select! {
                    m = r.next() => match m {
                        Some(Ok(Message::Text(t))) => {
                            for line in t.lines() {
                                if line.starts_with("PING") {
                                    let _ = w.send(Message::text(line.replacen("PING", "PONG", 1))).await;
                                } else if line.contains(" RECONNECT") {
                                    ok = false;
                                } else {
                                    handle_line(&st, line, false);
                                }
                            }
                        }
                        Some(Ok(Message::Close(_))) | None | Some(Err(_)) => ok = false,
                        _ => {}
                    },
                    c = rx.recv() => match c {
                        Some(IrcCmd::Join(ch)) => if joined.insert(ch.clone()) {
                            st.emit(status(&key(&ch), "connecting", None, None));
                            tokio::spawn(load_history(st.clone(), ch.clone()));
                            ok = w.send(Message::text(format!("JOIN #{ch}"))).await.is_ok();
                        },
                        Some(IrcCmd::Part(ch)) => if joined.remove(&ch) {
                            ok = w.send(Message::text(format!("PART #{ch}"))).await.is_ok();
                        },
                        None => return,
                    },
                    _ = ping.tick() => ok = w.send(Message::text("PING :tmi.twitch.tv")).await.is_ok(),
                }
            }
        }
        for c in &joined {
            st.emit(status(&key(c), "error", None, Some("Disconnected, reconnecting…".into())));
        }
        let sleep = tokio::time::sleep(Duration::from_secs(backoff));
        backoff = (backoff * 2).min(30);
        tokio::pin!(sleep);
        loop {
            tokio::select! {
                _ = &mut sleep => break,
                c = rx.recv() => match c {
                    Some(IrcCmd::Join(ch)) => { joined.insert(ch); }
                    Some(IrcCmd::Part(ch)) => { joined.remove(&ch); }
                    None => return,
                },
            }
        }
    }
}

// ---------------------------------------------------------------- Helix + auth

async fn refresh(st: &AppState, a: &TwitchAuth) -> Result<TwitchAuth> {
    let r: Value = st
        .http
        .post("https://id.twitch.tv/oauth2/token")
        .form(&[("client_id", a.client_id.as_str()), ("grant_type", "refresh_token"), ("refresh_token", a.refresh.as_str())])
        .send()
        .await?
        .json()
        .await?;
    let access = r["access_token"].as_str().ok_or_else(|| anyhow!("Twitch login expired, sign in again"))?;
    let mut n = a.clone();
    n.access = access.to_string();
    if let Some(rt) = r["refresh_token"].as_str() {
        n.refresh = rt.to_string();
    }
    secrets::save("twitch", &n);
    Ok(n)
}

pub async fn helix(st: &AppState, method: reqwest::Method, path: &str, query: &[(&str, String)], body: Option<Value>) -> Result<Value> {
    let mut guard = st.twitch.auth.lock().await;
    let Some(auth) = guard.clone() else { bail!("Sign in to Twitch in Settings → Accounts first") };
    let mut auth = auth;
    for attempt in 0..2 {
        let mut req = st
            .http
            .request(method.clone(), format!("https://api.twitch.tv/helix/{path}"))
            .query(query)
            .header("Client-Id", &auth.client_id)
            .bearer_auth(&auth.access);
        if let Some(b) = &body {
            req = req.json(b);
        }
        let r = req.send().await?;
        let code = r.status();
        if code == reqwest::StatusCode::UNAUTHORIZED && attempt == 0 {
            auth = refresh(st, &auth).await?;
            *guard = Some(auth.clone());
            continue;
        }
        let text = r.text().await.unwrap_or_default();
        let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
        if !code.is_success() {
            let msg = v["message"].as_str().unwrap_or(code.as_str());
            if msg.to_lowercase().contains("missing scope") {
                bail!("This needs a new Twitch permission. Sign out of Twitch and sign in again in Settings → Accounts");
            }
            bail!("{msg}");
        }
        return Ok(v);
    }
    bail!("Twitch login expired, sign in again")
}

pub async fn me(st: &AppState) -> Option<TwitchAuth> {
    st.twitch.auth.lock().await.clone()
}

/// Starts the device-code login; returns the code the user types in the browser. Finishes in
/// the background and emits "accounts-changed".
pub async fn login_start(st: Arc<AppState>, client_id: String) -> Result<Value> {
    let r: Value = st
        .http
        .post("https://id.twitch.tv/oauth2/device")
        .form(&[("client_id", client_id.as_str()), ("scopes", SCOPES)])
        .send()
        .await?
        .json()
        .await?;
    let device = r["device_code"].as_str().ok_or_else(|| anyhow!("{}", r["message"].as_str().unwrap_or("Twitch rejected the Client ID")))?.to_string();
    let interval = r["interval"].as_u64().unwrap_or(5);
    let out = json!({ "userCode": r["user_code"], "uri": r["verification_uri"] });
    tokio::spawn(async move {
        for _ in 0..(600 / interval) {
            tokio::time::sleep(Duration::from_secs(interval)).await;
            let Ok(resp) = st
                .http
                .post("https://id.twitch.tv/oauth2/token")
                .form(&[
                    ("client_id", client_id.as_str()),
                    ("scopes", SCOPES),
                    ("device_code", device.as_str()),
                    ("grant_type", "urn:ietf:params:oauth:grant-type:device_code"),
                ])
                .send()
                .await
            else {
                continue;
            };
            let Ok(v) = resp.json::<Value>().await else { continue };
            let Some(access) = v["access_token"].as_str() else {
                if v["message"].as_str() == Some("authorization_pending") {
                    continue;
                }
                break;
            };
            let Ok(val) = st.http.get("https://id.twitch.tv/oauth2/validate").header("Authorization", format!("OAuth {access}")).send().await else { break };
            let Ok(val) = val.json::<Value>().await else { break };
            let auth = TwitchAuth {
                client_id: client_id.clone(),
                access: access.to_string(),
                refresh: v["refresh_token"].as_str().unwrap_or_default().to_string(),
                user_id: val["user_id"].as_str().unwrap_or_default().to_string(),
                login: val["login"].as_str().unwrap_or_default().to_string(),
            };
            secrets::save("twitch", &auth);
            *st.twitch.auth.lock().await = Some(auth);
            after_login(&st).await;
            break;
        }
        let _ = st.app.emit("accounts-changed", ());
    });
    Ok(out)
}

pub async fn after_login(st: &Arc<AppState>) {
    if let Ok(v) = helix(st, reqwest::Method::GET, "chat/badges/global", &[], None).await {
        st.emotes.set_global_badges(&v);
    }
}

fn room_of(st: &AppState, channel: &str) -> Result<String> {
    st.twitch.rooms.read().get(channel).cloned().ok_or_else(|| anyhow!("Still connecting to #{channel}, try again in a second"))
}

pub async fn send(st: &AppState, channel: &str, text: &str, reply_to: Option<String>) -> Result<()> {
    let me = me(st).await.ok_or_else(|| anyhow!("Sign in to Twitch to send messages"))?;
    let room = room_of(st, channel)?;
    let mut body = json!({ "broadcaster_id": room, "sender_id": me.user_id, "message": text });
    if let Some(r) = reply_to {
        body["reply_parent_message_id"] = json!(r);
    }
    let v = helix(st, reqwest::Method::POST, "chat/messages", &[], Some(body)).await?;
    let d = &v["data"][0];
    if d["is_sent"].as_bool() == Some(false) {
        bail!("{}", d["drop_reason"]["message"].as_str().unwrap_or("Twitch dropped the message"));
    }
    Ok(())
}

pub async fn moderate(st: &AppState, channel: &str, action: &str, user_id: &str, message_id: Option<&str>, seconds: Option<u64>) -> Result<()> {
    use reqwest::Method;
    let me = me(st).await.ok_or_else(|| anyhow!("Sign in to Twitch to moderate"))?;
    let room = room_of(st, channel)?;
    let bm = || vec![("broadcaster_id", room.clone()), ("moderator_id", me.user_id.clone())];
    let bu = || vec![("broadcaster_id", room.clone()), ("user_id", user_id.to_string())];
    match action {
        "delete" => {
            let mut q = bm();
            q.push(("message_id", message_id.unwrap_or_default().to_string()));
            helix(st, Method::DELETE, "moderation/chat", &q, None).await?;
        }
        "timeout" | "ban" => {
            let mut data = json!({ "user_id": user_id });
            if action == "timeout" {
                data["duration"] = json!(seconds.unwrap_or(600));
            }
            helix(st, Method::POST, "moderation/bans", &bm(), Some(json!({ "data": data }))).await?;
        }
        "unban" => {
            let mut q = bm();
            q.push(("user_id", user_id.to_string()));
            helix(st, Method::DELETE, "moderation/bans", &q, None).await?;
        }
        "mod" => drop(helix(st, Method::POST, "moderation/moderators", &bu(), None).await?),
        "unmod" => drop(helix(st, Method::DELETE, "moderation/moderators", &bu(), None).await?),
        "vip" => drop(helix(st, Method::POST, "channels/vips", &bu(), None).await?),
        "unvip" => drop(helix(st, Method::DELETE, "channels/vips", &bu(), None).await?),
        _ => bail!("Unknown action {action}"),
    }
    Ok(())
}

pub async fn user_info(st: &AppState, user_id: &str) -> Result<Value> {
    let v = helix(st, reqwest::Method::GET, "users", &[("id", user_id.to_string())], None).await?;
    let u = &v["data"][0];
    Ok(json!({ "createdAt": u["created_at"], "avatar": u["profile_image_url"], "description": u["description"] }))
}

/// Polls viewer counts for joined channels while signed in.
pub async fn viewer_task(st: Arc<AppState>) {
    loop {
        tokio::time::sleep(Duration::from_secs(60)).await;
        if me(&st).await.is_none() {
            continue;
        }
        let chans: Vec<String> = st.joined.lock().iter().filter_map(|k| k.strip_prefix("twitch:").map(String::from)).collect();
        if chans.is_empty() {
            continue;
        }
        let q: Vec<(&str, String)> = chans.iter().map(|c| ("user_login", c.clone())).collect();
        let Ok(v) = helix(&st, reqwest::Method::GET, "streams", &q, None).await else { continue };
        let mut live = HashMap::new();
        for s in v["data"].as_array().into_iter().flatten() {
            if let Some(l) = s["user_login"].as_str() {
                live.insert(l.to_lowercase(), s["viewer_count"].as_u64());
            }
        }
        for c in chans {
            let viewers = live.get(&c).copied().flatten();
            st.emit(ChatEvent::Status { channel: key(&c), state: "connected".into(), live: Some(live.contains_key(&c)), viewers, detail: None });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::parse;

    #[test]
    fn one_word_message_without_colon() {
        let m = parse("@id=1 :a!a@a.tmi.twitch.tv PRIVMSG #urmamge hello").unwrap();
        assert_eq!(m.params, vec!["#urmamge"]);
        assert_eq!(m.trailing, Some("hello"));
    }

    #[test]
    fn normal_message() {
        let m = parse(r"@id=1;display-name=A\sB :a!a@a.tmi.twitch.tv PRIVMSG #urmamge :hi there :)").unwrap();
        assert_eq!(m.trailing, Some("hi there :)"));
        assert_eq!(m.tags["display-name"], "A B");
    }

    #[test]
    fn join_keeps_its_channel() {
        let m = parse(":a!a@a.tmi.twitch.tv JOIN #urmamge").unwrap();
        assert_eq!(m.params, vec!["#urmamge"]);
        assert_eq!(m.trailing, None);
    }
}

/// Turns a chat mode on or off. `value`: true/false for emote/subs/unique, seconds for slow
/// (0 = off), minutes for followers (-1 = off).
pub async fn set_mode(st: &AppState, channel: &str, mode: &str, value: &Value) -> Result<()> {
    let me = me(st).await.ok_or_else(|| anyhow!("Sign in to Twitch to change chat modes"))?;
    let room = room_of(st, channel)?;
    let on = value.as_bool().unwrap_or(false);
    let n = value.as_i64().unwrap_or(0);
    let body = match mode {
        "emote" => json!({ "emote_mode": on }),
        "subs" => json!({ "subscriber_mode": on }),
        "unique" => json!({ "unique_chat_mode": on }),
        "slow" if n > 0 => json!({ "slow_mode": true, "slow_mode_wait_time": n }),
        "slow" => json!({ "slow_mode": false }),
        "followers" if n >= 0 => json!({ "follower_mode": true, "follower_mode_duration": n }),
        "followers" => json!({ "follower_mode": false }),
        _ => bail!("Unknown chat mode {mode}"),
    };
    helix(st, reqwest::Method::PATCH, "chat/settings", &[("broadcaster_id", room), ("moderator_id", me.user_id)], Some(body)).await?;
    Ok(())
}

/// Everyone in a channel's chat right now (Twitch only tells moderators).
pub async fn chatters(st: &AppState, channel: &str) -> Result<Value> {
    let me = me(st).await.ok_or_else(|| anyhow!("Sign in to Twitch to see the full chatter list"))?;
    let room = room_of(st, channel)?;
    let mut users = Vec::new();
    let mut total = 0;
    let mut cursor: Option<String> = None;
    for _ in 0..10 {
        let mut q = vec![("broadcaster_id", room.clone()), ("moderator_id", me.user_id.clone()), ("first", "1000".to_string())];
        if let Some(c) = &cursor {
            q.push(("after", c.clone()));
        }
        let v = helix(st, reqwest::Method::GET, "chat/chatters", &q, None).await?;
        total = v["total"].as_u64().unwrap_or(0);
        for u in v["data"].as_array().into_iter().flatten() {
            users.push(json!({ "login": u["user_login"], "display": u["user_name"] }));
        }
        cursor = v["pagination"]["cursor"].as_str().map(String::from);
        if cursor.is_none() {
            break;
        }
    }
    Ok(json!({ "total": total, "users": users }))
}

pub fn modes_of(st: &AppState, channel: &str) -> Option<RoomModes> {
    st.twitch.modes.read().get(channel).cloned()
}

/// True when the saved Twitch login is missing permissions newer versions of Chat+ ask for.
pub async fn needs_relogin(st: &AppState) -> bool {
    let Some(a) = me(st).await else { return false };
    let Ok(r) = st.http.get("https://id.twitch.tv/oauth2/validate").header("Authorization", format!("OAuth {}", a.access)).send().await else { return false };
    let Ok(v) = r.json::<Value>().await else { return false };
    let Some(have) = v["scopes"].as_array() else { return false };
    let have: HashSet<&str> = have.iter().filter_map(|s| s.as_str()).collect();
    SCOPES.split(' ').any(|s| !have.contains(s))
}
