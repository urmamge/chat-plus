//! The bits of Twitch's activity feed that never reach chat, for the signed-in user's own
//! channel: follows, channel point redemptions, hype trains, shoutouts, charity donations and
//! Power-ups that don't post a message. Subs, gift subs, raids and cheers already come through
//! IRC as USERNOTICE/PRIVMSG lines, so they're left out here.

use crate::model::*;
use crate::twitch::{self, TwitchAuth};
use crate::AppState;
use anyhow::{anyhow, Result};
use futures_util::StreamExt;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tokio::time::Instant;
use tokio_tungstenite::tungstenite::Message;

type Ws = tokio_tungstenite::WebSocketStream<tokio_tungstenite::MaybeTlsStream<tokio::net::TcpStream>>;

/// (type, version, whether the condition also needs moderator_user_id)
const SUBSCRIPTIONS: &[(&str, &str, bool)] = &[
    ("channel.follow", "2", true),
    ("channel.channel_points_custom_reward_redemption.add", "1", false),
    ("channel.channel_points_automatic_reward_redemption.add", "2", false),
    ("channel.bits.use", "1", false),
    ("channel.hype_train.begin", "2", false),
    ("channel.hype_train.progress", "2", false),
    ("channel.hype_train.end", "2", false),
    ("channel.shoutout.receive", "1", true),
    ("channel.charity_campaign.donate", "1", false),
];

/// Follows this close together go on one line, so a raid or a follow bot doesn't bury the chat.
const FOLLOW_GROUP: Duration = Duration::from_secs(4);

/// Keeps a session open while you're signed in and your own channel is open in a tab.
pub async fn task(st: Arc<AppState>) {
    let mut backoff = 30;
    loop {
        tokio::time::sleep(Duration::from_secs(5)).await;
        let Some(me) = wanted(&st).await else { continue };
        let started = Instant::now();
        match session(&st, &me).await {
            Ok(()) => backoff = 30,
            Err(e) => {
                eprintln!("activity feed: {e}");
                if started.elapsed() > Duration::from_secs(300) {
                    backoff = 30;
                }
                // Signing in again (for the new permissions, say) shouldn't have to wait this out.
                let until = Instant::now() + Duration::from_secs(backoff);
                while Instant::now() < until && twitch::me(&st).await.is_some_and(|a| a.access == me.access) {
                    tokio::time::sleep(Duration::from_secs(5)).await;
                }
                backoff = (backoff * 2).min(600);
            }
        }
    }
}

/// The signed-in account, if its own channel is open somewhere.
async fn wanted(st: &AppState) -> Option<TwitchAuth> {
    let me = twitch::me(st).await?;
    st.joined.lock().contains(&twitch::key(&me.login)).then_some(me)
}

async fn session(st: &Arc<AppState>, me: &TwitchAuth) -> Result<()> {
    let (mut ws, id, mut keepalive) = connect("wss://eventsub.wss.twitch.tv/ws?keepalive_timeout_seconds=30").await?;
    if subscribe(st, me, &id).await == 0 {
        return Err(anyhow!("couldn't subscribe to anything, the Twitch login may be missing the newer permissions"));
    }
    let mut feed = Feed { channel: twitch::key(&me.login), follows: Arc::new(Mutex::new(Vec::new())), levels: HashMap::new() };
    let mut deadline = Instant::now() + keepalive;
    let mut check = tokio::time::interval(Duration::from_secs(5));
    loop {
        tokio::select! {
            m = tokio::time::timeout_at(deadline, ws.next()) => {
                let text = match m {
                    Err(_) => return Err(anyhow!("Twitch stopped sending keepalives")),
                    Ok(Some(Ok(Message::Text(t)))) => t,
                    Ok(Some(Ok(Message::Close(_))) | None) => return Err(anyhow!("Twitch closed the connection")),
                    Ok(Some(Err(e))) => return Err(e.into()),
                    Ok(Some(Ok(_))) => continue,
                };
                deadline = Instant::now() + keepalive;
                let v: Value = serde_json::from_str(&text)?;
                match v["metadata"]["message_type"].as_str() {
                    Some("notification") => feed.handle(st, &v),
                    // The new connection keeps the subscriptions. The old one only closes once
                    // the new one has said hello, so nothing is missed in between.
                    Some("session_reconnect") => {
                        let url = v["payload"]["session"]["reconnect_url"].as_str().ok_or_else(|| anyhow!("reconnect without a URL"))?;
                        (ws, _, keepalive) = connect(url).await?;
                        deadline = Instant::now() + keepalive;
                    }
                    _ => {}
                }
            }
            _ = check.tick() => if wanted(st).await.is_none_or(|w| w.user_id != me.user_id) {
                return Ok(());
            },
        }
    }
}

/// Connects and waits for the welcome, which carries the session id to subscribe with.
async fn connect(url: &str) -> Result<(Ws, String, Duration)> {
    let (mut ws, _) = tokio_tungstenite::connect_async(url).await?;
    loop {
        let m = tokio::time::timeout(Duration::from_secs(15), ws.next()).await?.ok_or_else(|| anyhow!("closed before the welcome"))??;
        let Message::Text(t) = m else { continue };
        let v: Value = serde_json::from_str(&t)?;
        if v["metadata"]["message_type"] != "session_welcome" {
            continue;
        }
        let s = &v["payload"]["session"];
        let id = s["id"].as_str().ok_or_else(|| anyhow!("welcome without a session id"))?.to_string();
        // A bit of slack on top, Twitch's timer and ours don't start at quite the same moment.
        let keepalive = Duration::from_secs(s["keepalive_timeout_seconds"].as_u64().unwrap_or(30) + 10);
        return Ok((ws, id, keepalive));
    }
}

/// Returns how many subscriptions worked. Some can fail on their own (a channel that can't have
/// hype trains, say) and the rest still do their job.
async fn subscribe(st: &AppState, me: &TwitchAuth, session: &str) -> usize {
    let mut ok = 0;
    for (kind, version, moderator) in SUBSCRIPTIONS {
        let mut condition = json!({ "broadcaster_user_id": me.user_id });
        if *moderator {
            condition["moderator_user_id"] = json!(me.user_id);
        }
        let body = json!({ "type": kind, "version": version, "condition": condition, "transport": { "method": "websocket", "session_id": session } });
        match twitch::helix(st, reqwest::Method::POST, "eventsub/subscriptions", &[], Some(body)).await {
            Ok(_) => ok += 1,
            Err(e) => eprintln!("activity feed: couldn't subscribe to {kind}: {e}"),
        }
    }
    ok
}

struct Feed {
    channel: String,
    /// Followers waiting to be shown together
    follows: Arc<Mutex<Vec<Value>>>,
    /// Hype train id -> the last level announced
    levels: HashMap<String, u64>,
}

impl Feed {
    fn handle(&mut self, st: &Arc<AppState>, v: &Value) {
        let kind = v["metadata"]["subscription_type"].as_str().unwrap_or_default();
        let e = &v["payload"]["event"];
        // Twitch can send a notification twice. Same message_id both times, and the chat
        // already skips ids it's seen.
        let id = format!("es-{}", v["metadata"]["message_id"].as_str().unwrap_or_default());
        match kind {
            "channel.follow" => self.follow(st, e),
            "channel.hype_train.progress" => {
                let level = e["level"].as_u64().unwrap_or(1);
                let last = self.levels.insert(e["id"].as_str().unwrap_or_default().to_string(), level).unwrap_or(1);
                if level > last {
                    emit(st, &self.channel, id, MsgKind::HypeTrain, format!("{} reached level {level}", train(e)), None);
                }
            }
            _ => {
                if kind == "channel.hype_train.begin" {
                    self.levels.insert(e["id"].as_str().unwrap_or_default().to_string(), e["level"].as_u64().unwrap_or(1));
                }
                if let Some((k, text)) = describe(kind, e) {
                    emit(st, &self.channel, id, k, text, e["user_id"].is_string().then_some(e));
                }
            }
        }
    }

    fn follow(&self, st: &Arc<AppState>, e: &Value) {
        let mut q = self.follows.lock();
        q.push(e.clone());
        if q.len() > 1 {
            return;
        }
        let (st, q, channel) = (st.clone(), self.follows.clone(), self.channel.clone());
        tokio::spawn(async move {
            tokio::time::sleep(FOLLOW_GROUP).await;
            let who = std::mem::take(&mut *q.lock());
            let names: Vec<&str> = who.iter().map(|e| e["user_name"].as_str().unwrap_or("Someone")).collect();
            // Ignored users can only be hidden when it's one follow on its own.
            let user = (who.len() == 1).then(|| &who[0]);
            emit(&st, &channel, format!("es-follow-{}", rand::random::<u64>()), MsgKind::Follow, followed(&names), user);
        });
    }
}

fn emit(st: &AppState, channel: &str, id: String, kind: MsgKind, text: String, user: Option<&Value>) {
    let mut author = Author::default();
    if let Some(e) = user {
        author.id = e["user_id"].as_str().unwrap_or_default().to_string();
        author.login = e["user_login"].as_str().unwrap_or_default().to_string();
    }
    st.emit(ChatEvent::Message {
        msg: ChatMessage {
            id,
            platform: Platform::Twitch,
            channel: channel.to_string(),
            ts: chrono::Utc::now().timestamp_millis(),
            author,
            fragments: Vec::new(),
            text: String::new(),
            kind,
            action: false,
            first_msg: false,
            event_text: Some(text),
            reply_to: None,
            history: false,
        },
    });
}

fn followed(names: &[&str]) -> String {
    match names {
        [a] => format!("{a} followed"),
        [a, b] => format!("{a} and {b} followed"),
        [a, b, c] => format!("{a}, {b} and {c} followed"),
        [a, b, rest @ ..] => format!("{a}, {b} and {} others followed", rest.len()),
        [] => String::new(),
    }
}

/// The line for every event except follows and hype train levels, or None for ones chat
/// already shows.
fn describe(kind: &str, e: &Value) -> Option<(MsgKind, String)> {
    let user = e["user_name"].as_str().unwrap_or("Someone");
    Some(match kind {
        "channel.channel_points_custom_reward_redemption.add" => {
            let r = &e["reward"];
            (MsgKind::Redemption, format!("{user} redeemed {} ({})", r["title"].as_str()?, points(r["cost"].as_u64().unwrap_or(0))))
        }
        "channel.channel_points_automatic_reward_redemption.add" => {
            let r = &e["reward"];
            let emote = r["emote"]["name"].as_str().unwrap_or("an emote");
            let what = match r["type"].as_str()? {
                "random_sub_emote_unlock" => format!("unlocked a random emote, {emote}"),
                "chosen_sub_emote_unlock" => format!("unlocked {emote}"),
                "chosen_modified_sub_emote_unlock" => format!("unlocked a modified {emote}"),
                // Highlighted messages and skipping sub-only mode show up as the message itself.
                _ => return None,
            };
            (MsgKind::Redemption, format!("{user} {what} ({})", points(r["channel_points"].as_u64().unwrap_or(0))))
        }
        "channel.bits.use" => {
            let what = match (e["type"].as_str()?, e["power_up"]["type"].as_str()) {
                ("power_up", Some("celebration")) => "sent an on-screen celebration".to_string(),
                ("custom_power_up", _) => format!("used {}", e["custom_power_up"]["title"].as_str().unwrap_or("a Power-up")),
                // Cheers, message effects and gigantified emotes arrive with their chat message.
                _ => return None,
            };
            (MsgKind::PowerUp, format!("{user} {what} ({} bits)", e["bits"].as_u64().unwrap_or(0)))
        }
        "channel.hype_train.begin" => (MsgKind::HypeTrain, format!("{} started", train(e))),
        "channel.hype_train.end" => (MsgKind::HypeTrain, format!("{} ended at level {}", train(e), e["level"].as_u64().unwrap_or(1))),
        "channel.shoutout.receive" => {
            let from = e["from_broadcaster_user_name"].as_str()?;
            (MsgKind::Shoutout, format!("{from} gave you a shoutout"))
        }
        "channel.charity_campaign.donate" => {
            (MsgKind::Charity, format!("{user} donated {} to {}", money(&e["amount"]), e["charity_name"].as_str().unwrap_or("charity")))
        }
        _ => return None,
    })
}

fn train(e: &Value) -> String {
    let name = match e["type"].as_str() {
        Some("golden_kappa") => "Golden Kappa Train",
        Some("treasure") => "Treasure Train",
        Some("mythic") => "Mythic Hype Train",
        _ => "Hype Train",
    };
    if e["is_shared_train"].as_bool() == Some(true) { format!("Shared {name}") } else { name.to_string() }
}

fn points(n: u64) -> String {
    if n == 1 { "1 point".into() } else { format!("{n} points") }
}

/// Twitch sends amounts in the smallest unit: 550 with 2 decimal places is 5.50.
fn money(a: &Value) -> String {
    let dp = a["decimal_places"].as_u64().unwrap_or(2) as usize;
    let n = a["value"].as_f64().unwrap_or(0.0) / 10f64.powi(dp as i32);
    let n = format!("{n:.dp$}");
    match a["currency"].as_str().unwrap_or_default() {
        "GBP" => format!("£{n}"),
        "USD" => format!("${n}"),
        "EUR" => format!("€{n}"),
        c => format!("{n} {c}"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn text(kind: &str, e: Value) -> Option<String> {
        describe(kind, &e).map(|(_, t)| t)
    }

    #[test]
    fn follow_groups() {
        assert_eq!(followed(&["a"]), "a followed");
        assert_eq!(followed(&["a", "b"]), "a and b followed");
        assert_eq!(followed(&["a", "b", "c"]), "a, b and c followed");
        assert_eq!(followed(&["a", "b", "c", "d", "e"]), "a, b and 3 others followed");
    }

    #[test]
    fn custom_reward() {
        let e = json!({ "user_name": "Viewer", "user_input": "", "reward": { "title": "Hydrate", "cost": 500 } });
        assert_eq!(text("channel.channel_points_custom_reward_redemption.add", e).unwrap(), "Viewer redeemed Hydrate (500 points)");
    }

    #[test]
    fn emote_unlock_shown_but_highlight_left_to_chat() {
        let unlock = json!({ "user_name": "V", "reward": { "type": "chosen_sub_emote_unlock", "channel_points": 2000, "emote": { "id": "1", "name": "urmamgeHi" } } });
        assert_eq!(text("channel.channel_points_automatic_reward_redemption.add", unlock).unwrap(), "V unlocked urmamgeHi (2000 points)");
        let highlight = json!({ "user_name": "V", "reward": { "type": "send_highlighted_message", "channel_points": 200, "emote": null } });
        assert_eq!(text("channel.channel_points_automatic_reward_redemption.add", highlight), None);
    }

    #[test]
    fn bits_only_for_power_ups_that_skip_chat() {
        let cheer = json!({ "user_name": "V", "bits": 100, "type": "cheer", "power_up": null });
        assert_eq!(text("channel.bits.use", cheer), None);
        let gigantify = json!({ "user_name": "V", "bits": 50, "type": "power_up", "power_up": { "type": "gigantify_an_emote" } });
        assert_eq!(text("channel.bits.use", gigantify), None);
        let party = json!({ "user_name": "V", "bits": 300, "type": "power_up", "power_up": { "type": "celebration" } });
        assert_eq!(text("channel.bits.use", party).unwrap(), "V sent an on-screen celebration (300 bits)");
    }

    #[test]
    fn hype_trains() {
        let e = json!({ "type": "golden_kappa", "is_shared_train": false, "level": 1 });
        assert_eq!(text("channel.hype_train.begin", e).unwrap(), "Golden Kappa Train started");
        let e = json!({ "type": "regular", "is_shared_train": true, "level": 4 });
        assert_eq!(text("channel.hype_train.end", e).unwrap(), "Shared Hype Train ended at level 4");
    }

    #[test]
    fn charity_amounts() {
        let e = json!({ "user_name": "V", "charity_name": "Mind", "amount": { "value": 550, "decimal_places": 2, "currency": "GBP" } });
        assert_eq!(text("channel.charity_campaign.donate", e).unwrap(), "V donated £5.50 to Mind");
        assert_eq!(money(&json!({ "value": 1000, "decimal_places": 0, "currency": "JPY" })), "1000 JPY");
    }

    #[test]
    fn shoutout() {
        let e = json!({ "from_broadcaster_user_name": "Friend", "viewer_count": 40 });
        assert_eq!(text("channel.shoutout.receive", e).unwrap(), "Friend gave you a shoutout");
    }
}
