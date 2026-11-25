//! YouTube: chat is read through the same internal endpoint the youtube.com chat popout uses
//! (no account, no API quota). Sending and moderation use the official Data API with the
//! user's own Google OAuth client.

use crate::model::*;
use crate::{secrets, AppState};
use anyhow::{anyhow, bail, Result};
use base64::Engine;
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::Digest;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tauri_plugin_opener::OpenerExt;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
const COOKIE: &str = "SOCS=CAI; CONSENT=YES+1";

#[derive(Clone, Serialize, Deserialize)]
pub struct YtAuth {
    pub refresh: String,
    pub access: String,
    pub expires_at: i64,
    pub channel_id: String,
    pub name: String,
}

pub struct YouTube {
    /// channel key -> current live video id
    pub live: RwLock<HashMap<String, String>>,
    chat_ids: RwLock<HashMap<String, String>>,
    /// "liveChatId/channelId" -> ban id, for bans made from Chat+ (YouTube needs the id to unban)
    bans: RwLock<HashMap<String, String>>,
    pub auth: tokio::sync::Mutex<Option<YtAuth>>,
}

impl YouTube {
    pub fn new() -> Self {
        YouTube { live: RwLock::new(HashMap::new()), chat_ids: RwLock::new(HashMap::new()), bans: RwLock::new(HashMap::new()), auth: tokio::sync::Mutex::new(secrets::load("youtube")) }
    }
}

// ---------------------------------------------------------------- reading

fn between<'a>(s: &'a str, start: &str, end: &str) -> Option<&'a str> {
    let i = s.find(start)? + start.len();
    let j = s[i..].find(end)?;
    Some(&s[i..i + j])
}

fn initial_data(html: &str) -> Option<Value> {
    let i = html.find("ytInitialData")?;
    let j = html[i..].find('{')? + i;
    serde_json::Deserializer::from_str(&html[j..]).into_iter::<Value>().next()?.ok()
}

async fn get_html(st: &AppState, url: &str) -> Result<String> {
    Ok(st.http.get(url).header("User-Agent", UA).header("Cookie", COOKIE).header("Accept-Language", "en-GB,en;q=0.9").send().await?.text().await?)
}

/// Finds the live (or about-to-start) video for a channel handle or id.
async fn find_live(st: &AppState, target: &str) -> Result<Option<String>> {
    let url = if target.starts_with('@') {
        format!("https://www.youtube.com/{target}/live")
    } else if target.starts_with("UC") && target.len() == 24 {
        format!("https://www.youtube.com/channel/{target}/live")
    } else {
        format!("https://www.youtube.com/@{target}/live")
    };
    let html = get_html(st, &url).await?;
    let id = between(&html, "<link rel=\"canonical\" href=\"https://www.youtube.com/watch?v=", "\"");
    Ok(id.filter(|_| html.contains("\"isLive\":true") || html.contains("\"isLiveNow\":true") || html.contains("\"isUpcoming\":true")).map(String::from))
}

fn continuation(c: &Value) -> Option<(String, u64)> {
    for k in ["invalidationContinuationData", "timedContinuationData", "reloadContinuationData"] {
        if let Some(t) = c[k]["continuation"].as_str() {
            return Some((t.to_string(), c[k]["timeoutMs"].as_u64().unwrap_or(2000)));
        }
    }
    None
}

fn simple(v: &Value) -> String {
    if let Some(s) = v["simpleText"].as_str() {
        return s.to_string();
    }
    v["runs"].as_array().into_iter().flatten().filter_map(|r| r["text"].as_str()).collect()
}

fn runs(st: &AppState, v: &Value) -> (Vec<Fragment>, String) {
    let mut out = Vec::new();
    let mut plain = String::new();
    for r in v["runs"].as_array().into_iter().flatten() {
        if let Some(t) = r["text"].as_str() {
            st.emotes.tokenize(None, t, &mut out, false);
            plain.push_str(t);
        } else if let Some(e) = r.get("emoji") {
            let name = e["shortcuts"][0].as_str().map(String::from).unwrap_or_else(|| e["emojiId"].as_str().unwrap_or_default().to_string());
            if e["isCustomEmoji"].as_bool() == Some(true) {
                let url = e["image"]["thumbnails"].as_array().and_then(|t| t.last()).and_then(|t| t["url"].as_str()).unwrap_or_default();
                out.push(Fragment::Emote { name: name.clone(), url: url.to_string(), provider: "youtube".into() });
                plain.push_str(&name);
            } else {
                let ch = e["emojiId"].as_str().unwrap_or_default();
                out.push(Fragment::Text { text: ch.to_string() });
                plain.push_str(ch);
            }
        }
    }
    (out, plain)
}

fn yt_author(r: &Value) -> Author {
    let display = simple(&r["authorName"]);
    let mut a = Author {
        id: r["authorExternalChannelId"].as_str().unwrap_or_default().to_string(),
        login: display.trim_start_matches('@').to_string(),
        display,
        ..Default::default()
    };
    for b in r["authorBadges"].as_array().into_iter().flatten() {
        let b = &b["liveChatAuthorBadgeRenderer"];
        let tooltip = b["tooltip"].as_str().unwrap_or_default().to_string();
        if let Some(thumbs) = b["customThumbnail"]["thumbnails"].as_array() {
            let url = thumbs.last().and_then(|t| t["url"].as_str()).map(String::from);
            a.badges.push(Badge { id: "member".into(), title: tooltip, url });
            continue;
        }
        match b["icon"]["iconType"].as_str() {
            Some("OWNER") => {
                a.is_broadcaster = true;
                a.is_mod = true;
                a.badges.push(Badge { id: "owner".into(), title: "Owner".into(), url: None });
            }
            Some("MODERATOR") => {
                a.is_mod = true;
                a.badges.push(Badge { id: "moderator".into(), title: "Moderator".into(), url: None });
            }
            Some("VERIFIED") => a.badges.push(Badge { id: "verified".into(), title: "Verified".into(), url: None }),
            _ => {}
        }
    }
    a
}

fn handle_action(st: &AppState, key: &str, a: &Value, history: bool) {
    if let Some(id) = a["markChatItemAsDeletedAction"]["targetItemId"].as_str() {
        st.emit(ChatEvent::Delete { channel: key.into(), id: id.into() });
        return;
    }
    if let Some(uid) = a["markChatItemsByAuthorAsDeletedAction"]["externalChannelId"].as_str() {
        st.emit(ChatEvent::ClearUser { channel: key.into(), user_id: uid.into() });
        return;
    }
    let Some(item) = a["addChatItemAction"]["item"].as_object() else { return };
    let Some((kind_name, r)) = item.iter().next() else { return };
    let (kind, event_text, msg_field, author_src) = match kind_name.as_str() {
        "liveChatTextMessageRenderer" => (MsgKind::Chat, None, &r["message"], r),
        "liveChatPaidMessageRenderer" => (MsgKind::Paid, Some(format!("{} Super Chat", simple(&r["purchaseAmountText"]))), &r["message"], r),
        "liveChatPaidStickerRenderer" => (MsgKind::Paid, Some(format!("{} Super Sticker", simple(&r["purchaseAmountText"]))), &Value::Null, r),
        "liveChatMembershipItemRenderer" => {
            let head = simple(&r["headerPrimaryText"]);
            let sub = simple(&r["headerSubtext"]);
            let t = [head, sub].into_iter().filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" · ");
            (MsgKind::Sub, Some(t), &r["message"], r)
        }
        "liveChatSponsorshipsGiftPurchaseAnnouncementRenderer" => {
            let h = &r["header"]["liveChatSponsorshipsHeaderRenderer"];
            (MsgKind::Sub, Some(simple(&h["primaryText"])), &Value::Null, h)
        }
        "liveChatSponsorshipsGiftRedemptionAnnouncementRenderer" => (MsgKind::Sub, Some(simple(&r["message"])), &Value::Null, r),
        _ => return,
    };
    let (fragments, text) = runs(st, msg_field);
    let msg = ChatMessage {
        id: r["id"].as_str().unwrap_or_default().to_string(),
        platform: Platform::Youtube,
        channel: key.into(),
        ts: r["timestampUsec"].as_str().and_then(|t| t.parse::<i64>().ok()).map(|u| u / 1000).unwrap_or_else(|| chrono::Utc::now().timestamp_millis()),
        author: yt_author(author_src),
        fragments,
        text,
        kind,
        action: false,
        first_msg: false,
        event_text,
        reply_to: None,
        history,
    };
    st.emit(ChatEvent::Message { msg });
}

async fn run_chat(st: &AppState, key: &str, vid: &str) -> Result<()> {
    let html = get_html(st, &format!("https://www.youtube.com/live_chat?is_popout=1&v={vid}")).await?;
    let api_key = between(&html, "\"INNERTUBE_API_KEY\":\"", "\"").ok_or_else(|| anyhow!("YouTube page changed (no API key)"))?.to_string();
    let version = between(&html, "\"INNERTUBE_CONTEXT_CLIENT_VERSION\":\"", "\"").unwrap_or("2.20261101.00.00").to_string();
    let data = initial_data(&html).ok_or_else(|| anyhow!("YouTube page changed (no chat data)"))?;
    let lcr = &data["contents"]["liveChatRenderer"];
    if lcr.is_null() {
        bail!("Chat is turned off for this stream");
    }
    let Some((mut cont, _)) = continuation(&lcr["continuations"][0]) else { bail!("Chat has ended") };
    st.emit(status(key, "connected", Some(true), None));
    for a in lcr["actions"].as_array().into_iter().flatten() {
        handle_action(st, key, a, true);
    }
    let url = format!("https://www.youtube.com/youtubei/v1/live_chat/get_live_chat?key={api_key}&prettyPrint=false");
    let mut failures = 0;
    loop {
        let body = json!({ "context": { "client": { "clientName": "WEB", "clientVersion": version, "hl": "en", "gl": "GB" } }, "continuation": cont });
        let resp = st.http.post(&url).header("User-Agent", UA).header("Cookie", COOKIE).json(&body).send().await;
        let v: Value = match resp {
            Ok(r) if r.status().is_success() => r.json().await.unwrap_or(Value::Null),
            _ => {
                failures += 1;
                if failures > 5 {
                    bail!("Lost connection to YouTube chat");
                }
                tokio::time::sleep(Duration::from_secs(3)).await;
                continue;
            }
        };
        failures = 0;
        let c = &v["continuationContents"]["liveChatContinuation"];
        if c.is_null() {
            return Ok(());
        }
        for a in c["actions"].as_array().into_iter().flatten() {
            handle_action(st, key, a, false);
        }
        let Some((next, timeout)) = continuation(&c["continuations"][0]) else { return Ok(()) };
        cont = next;
        tokio::time::sleep(Duration::from_millis(timeout.clamp(1000, 5000))).await;
    }
}

/// Runs for as long as the channel is open in a tab: waits for the channel to go live, reads
/// chat, then goes back to waiting when the stream ends.
pub async fn watch(st: Arc<AppState>, key: String, target: String) {
    loop {
        let vid = match target.strip_prefix("v:") {
            Some(v) => Ok(Some(v.to_string())),
            None => find_live(&st, &target).await,
        };
        match vid {
            Ok(Some(vid)) => {
                st.youtube.live.write().insert(key.clone(), vid.clone());
                st.emit(status(&key, "connecting", None, None));
                if let Err(e) = run_chat(&st, &key, &vid).await {
                    st.emit(status(&key, "error", None, Some(e.to_string())));
                } else {
                    st.emit(status(&key, "waiting", Some(false), Some("Stream ended".into())));
                }
                st.youtube.live.write().remove(&key);
                tokio::time::sleep(Duration::from_secs(30)).await;
            }
            Ok(None) => {
                st.emit(status(&key, "waiting", Some(false), Some("Not live; checking every minute".into())));
                tokio::time::sleep(Duration::from_secs(60)).await;
            }
            Err(e) => {
                st.emit(status(&key, "error", None, Some(e.to_string())));
                tokio::time::sleep(Duration::from_secs(60)).await;
            }
        }
    }
}

// ---------------------------------------------------------------- OAuth + Data API

fn client(st: &AppState) -> Result<(String, String)> {
    let s = st.settings.read();
    let mut id = s["accounts"]["youtubeClientId"].as_str().unwrap_or_default().trim().to_string();
    let mut secret = s["accounts"]["youtubeClientSecret"].as_str().unwrap_or_default().trim().to_string();
    // The user's own client (if they pasted one) wins over the built-in one.
    if id.is_empty() || secret.is_empty() {
        id = crate::GOOGLE_CLIENT_ID.to_string();
        secret = crate::GOOGLE_CLIENT_SECRET.to_string();
    }
    if id.is_empty() || secret.is_empty() {
        bail!("Add your Google OAuth client ID and secret in Settings → Accounts first");
    }
    Ok((id, secret))
}

pub async fn login(st: Arc<AppState>) -> Result<()> {
    let (cid, secret) = client(&st)?;
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await?;
    let redirect = format!("http://127.0.0.1:{}", listener.local_addr()?.port());
    let b64 = base64::engine::general_purpose::URL_SAFE_NO_PAD;
    let verifier = b64.encode(rand::random::<[u8; 32]>());
    let challenge = b64.encode(sha2::Sha256::digest(verifier.as_bytes()));
    let state = b64.encode(rand::random::<[u8; 16]>());
    let url = url::Url::parse_with_params(
        "https://accounts.google.com/o/oauth2/v2/auth",
        &[
            ("client_id", cid.as_str()),
            ("redirect_uri", redirect.as_str()),
            ("response_type", "code"),
            ("scope", "https://www.googleapis.com/auth/youtube.force-ssl"),
            ("code_challenge", challenge.as_str()),
            ("code_challenge_method", "S256"),
            ("access_type", "offline"),
            ("prompt", "consent"),
            ("state", state.as_str()),
        ],
    )?;
    st.app.opener().open_url(url.as_str(), None::<&str>)?;

    let code = tokio::time::timeout(Duration::from_secs(300), async {
        loop {
            let (mut sock, _) = listener.accept().await?;
            let mut buf = vec![0u8; 8192];
            let n = sock.read(&mut buf).await?;
            let req = String::from_utf8_lossy(&buf[..n]).to_string();
            let path = req.split_whitespace().nth(1).unwrap_or("/").to_string();
            let u = url::Url::parse(&format!("http://x{path}"))?;
            let q: HashMap<_, _> = u.query_pairs().into_owned().collect();
            if q.get("state") != Some(&state) {
                let _ = sock.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n").await;
                continue;
            }
            let page = if q.contains_key("code") { "Chat+ is signed in to YouTube. You can close this tab." } else { "YouTube sign-in was cancelled." };
            let body = format!("<!doctype html><meta charset=utf-8><title>Chat+</title><body style=\"font:16px system-ui;background:#18181b;color:#e4e4e7;padding:40px\">{page}</body>");
            let _ = sock.write_all(format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len()).as_bytes()).await;
            return q.get("code").cloned().ok_or_else(|| anyhow!("Sign-in was cancelled"));
        }
    })
    .await
    .map_err(|_| anyhow!("Sign-in timed out"))??;

    let t: Value = st
        .http
        .post("https://oauth2.googleapis.com/token")
        .form(&[
            ("client_id", cid.as_str()),
            ("client_secret", secret.as_str()),
            ("code", code.as_str()),
            ("code_verifier", verifier.as_str()),
            ("grant_type", "authorization_code"),
            ("redirect_uri", redirect.as_str()),
        ])
        .send()
        .await?
        .json()
        .await?;
    let access = t["access_token"].as_str().ok_or_else(|| anyhow!("{}", t["error_description"].as_str().unwrap_or("Google rejected the sign-in")))?;
    let me: Value = st.http.get("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true").bearer_auth(access).send().await?.json().await?;
    let auth = YtAuth {
        refresh: t["refresh_token"].as_str().unwrap_or_default().to_string(),
        access: access.to_string(),
        expires_at: chrono::Utc::now().timestamp() + t["expires_in"].as_i64().unwrap_or(3600),
        channel_id: me["items"][0]["id"].as_str().unwrap_or_default().to_string(),
        name: me["items"][0]["snippet"]["title"].as_str().unwrap_or("YouTube account").to_string(),
    };
    secrets::save("youtube", &auth);
    *st.youtube.auth.lock().await = Some(auth);
    Ok(())
}

async fn token(st: &AppState) -> Result<String> {
    let mut g = st.youtube.auth.lock().await;
    let a = g.as_mut().ok_or_else(|| anyhow!("Sign in to YouTube in Settings → Accounts to send or moderate"))?;
    if a.expires_at - 60 > chrono::Utc::now().timestamp() {
        return Ok(a.access.clone());
    }
    let (cid, secret) = client(st)?;
    let t: Value = st
        .http
        .post("https://oauth2.googleapis.com/token")
        .form(&[("client_id", cid.as_str()), ("client_secret", secret.as_str()), ("refresh_token", a.refresh.as_str()), ("grant_type", "refresh_token")])
        .send()
        .await?
        .json()
        .await?;
    let access = t["access_token"].as_str().ok_or_else(|| anyhow!("YouTube login expired, sign in again"))?;
    a.access = access.to_string();
    a.expires_at = chrono::Utc::now().timestamp() + t["expires_in"].as_i64().unwrap_or(3600);
    secrets::save("youtube", &*a);
    Ok(a.access.clone())
}

pub(crate) async fn api(st: &AppState, method: reqwest::Method, path: &str, query: &[(&str, &str)], body: Option<Value>) -> Result<Value> {
    let tok = token(st).await?;
    let mut req = st.http.request(method, format!("https://www.googleapis.com/youtube/v3/{path}")).query(query).bearer_auth(tok);
    if let Some(b) = body {
        req = req.json(&b);
    }
    let r = req.send().await?;
    let code = r.status();
    let text = r.text().await.unwrap_or_default();
    let v: Value = serde_json::from_str(&text).unwrap_or(Value::Null);
    if !code.is_success() {
        bail!("YouTube: {}", v["error"]["message"].as_str().unwrap_or(code.as_str()));
    }
    Ok(v)
}

async fn chat_id(st: &AppState, key: &str) -> Result<String> {
    let vid = st.youtube.live.read().get(key).cloned().ok_or_else(|| anyhow!("That YouTube channel isn't live"))?;
    if let Some(id) = st.youtube.chat_ids.read().get(&vid) {
        return Ok(id.clone());
    }
    let v = api(st, reqwest::Method::GET, "videos", &[("part", "liveStreamingDetails"), ("id", &vid)], None).await?;
    let id = v["items"][0]["liveStreamingDetails"]["activeLiveChatId"].as_str().ok_or_else(|| anyhow!("This stream's chat isn't active"))?.to_string();
    st.youtube.chat_ids.write().insert(vid, id.clone());
    Ok(id)
}

/// Polls viewer counts for live YouTube chats while signed in. One `videos.list` call covers up to
/// 50 streams and costs 1 of the 10,000 daily API units, so a minute's poll is cheap.
pub async fn viewer_task(st: Arc<AppState>) {
    loop {
        tokio::time::sleep(Duration::from_secs(60)).await;
        if st.youtube.auth.lock().await.is_none() {
            continue;
        }
        let live: Vec<(String, String)> = st.youtube.live.read().iter().map(|(k, v)| (k.clone(), v.clone())).collect();
        for chunk in live.chunks(50) {
            let ids = chunk.iter().map(|(_, v)| v.as_str()).collect::<Vec<_>>().join(",");
            let Ok(v) = api(&st, reqwest::Method::GET, "videos", &[("part", "liveStreamingDetails"), ("id", &ids)], None).await else { continue };
            let mut counts = HashMap::new();
            for it in v["items"].as_array().into_iter().flatten() {
                let n = it["liveStreamingDetails"]["concurrentViewers"].as_str().and_then(|n| n.parse::<u64>().ok());
                if let (Some(id), Some(n)) = (it["id"].as_str(), n) {
                    counts.insert(id.to_string(), n);
                }
            }
            for (key, vid) in chunk {
                // Still the same stream (it may have ended while we were asking).
                if st.youtube.live.read().get(key) != Some(vid) {
                    continue;
                }
                if let Some(&n) = counts.get(vid) {
                    st.emit(ChatEvent::Status { channel: key.clone(), state: "connected".into(), live: Some(true), viewers: Some(n), detail: None });
                }
            }
        }
    }
}

pub async fn send(st: &AppState, key: &str, text: &str) -> Result<()> {
    let cid = chat_id(st, key).await?;
    let body = json!({ "snippet": { "liveChatId": cid, "type": "textMessageEvent", "textMessageDetails": { "messageText": text } } });
    api(st, reqwest::Method::POST, "liveChat/messages", &[("part", "snippet")], Some(body)).await?;
    Ok(())
}

pub async fn moderate(st: &AppState, key: &str, action: &str, user_id: &str, text: Option<&str>, seconds: Option<u64>) -> Result<()> {
    use reqwest::Method;
    let cid = chat_id(st, key).await?;
    match action {
        "timeout" | "ban" => {
            let mut sn = json!({ "liveChatId": cid, "type": if action == "ban" { "permanent" } else { "temporary" }, "bannedUserDetails": { "channelId": user_id } });
            if action == "timeout" {
                sn["banDurationSeconds"] = json!(seconds.unwrap_or(300));
            }
            let v = api(st, Method::POST, "liveChat/bans", &[("part", "snippet")], Some(json!({ "snippet": sn }))).await?;
            if let Some(id) = v["id"].as_str() {
                st.youtube.bans.write().insert(format!("{cid}/{user_id}"), id.to_string());
            }
        }
        "unban" => {
            let id = st.youtube.bans.write().remove(&format!("{cid}/{user_id}")).ok_or_else(|| {
                anyhow!("YouTube only lets Chat+ unban people it banned itself during this stream. Unban them from the live chat's ⋮ menu or YouTube Studio instead")
            })?;
            api(st, Method::DELETE, "liveChat/bans", &[("id", &id)], None).await?;
        }
        "unmod" => {
            let v = api(st, Method::GET, "liveChat/moderators", &[("liveChatId", &cid), ("part", "snippet"), ("maxResults", "50")], None).await?;
            let id = v["items"]
                .as_array()
                .into_iter()
                .flatten()
                .find(|m| m["snippet"]["moderatorDetails"]["channelId"].as_str() == Some(user_id))
                .and_then(|m| m["id"].as_str())
                .ok_or_else(|| anyhow!("They aren't a moderator of this live chat"))?
                .to_string();
            api(st, Method::DELETE, "liveChat/moderators", &[("id", &id)], None).await?;
        }
        "mod" => {
            let sn = json!({ "liveChatId": cid, "moderatorDetails": { "channelId": user_id } });
            api(st, Method::POST, "liveChat/moderators", &[("part", "snippet")], Some(json!({ "snippet": sn }))).await?;
        }
        "delete" => {
            // Chat is read without the API, so its message ids differ; find the matching
            // message in the API's recent list by author and text.
            let v = api(st, Method::GET, "liveChat/messages", &[("liveChatId", &cid), ("part", "snippet,authorDetails"), ("maxResults", "2000")], None).await?;
            let want = text.unwrap_or_default().trim();
            let id = v["items"]
                .as_array()
                .into_iter()
                .flatten()
                .rev()
                .find(|m| m["authorDetails"]["channelId"].as_str() == Some(user_id) && m["snippet"]["displayMessage"].as_str().map(str::trim) == Some(want))
                .and_then(|m| m["id"].as_str())
                .ok_or_else(|| anyhow!("Couldn't find that message on YouTube"))?
                .to_string();
            api(st, Method::DELETE, "liveChat/messages", &[("id", &id)], None).await?;
        }
        _ => bail!("YouTube doesn't support that action"),
    }
    Ok(())
}
