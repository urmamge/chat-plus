//! Platform-neutral chat types shared by every connector, the UI and the overlay.

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Platform {
    Twitch,
    Youtube,
    Kick,
}

#[derive(Clone, Serialize, Debug)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Fragment {
    Text { text: String },
    Emote { name: String, url: String, provider: String },
    Mention { text: String },
    Link { text: String, url: String },
}

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Badge {
    /// e.g. "moderator", "subscriber", "member", "owner"
    pub id: String,
    pub title: String,
    pub url: Option<String>,
}

#[derive(Clone, Serialize, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Author {
    /// Twitch user id / YouTube channel id
    pub id: String,
    pub login: String,
    pub display: String,
    pub color: Option<String>,
    pub badges: Vec<Badge>,
    pub is_mod: bool,
    pub is_broadcaster: bool,
}

#[derive(Clone, Copy, Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum MsgKind {
    Chat,
    /// Super Chat / Super Sticker / bits
    Paid,
    /// Subs, resubs, gifted subs, memberships
    Sub,
    Raid,
    Announcement,
    /// Notices from the platform or from Chat+ itself
    System,
    // Twitch activity feed (eventsub.rs). Each has its own toggle in Settings.
    Follow,
    /// Channel point rewards and emote unlocks
    Redemption,
    HypeTrain,
    Shoutout,
    Charity,
    /// Bits Power-ups that don't post a chat message (celebrations, custom Power-ups)
    PowerUp,
}

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ReplyInfo {
    pub id: String,
    pub author: String,
    pub text: String,
}

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub platform: Platform,
    /// Channel key, e.g. "twitch:urmamge" or "youtube:@urmamge"
    pub channel: String,
    /// Unix milliseconds
    pub ts: i64,
    pub author: Author,
    pub fragments: Vec<Fragment>,
    pub text: String,
    pub kind: MsgKind,
    /// /me message
    pub action: bool,
    pub first_msg: bool,
    /// Headline for paid/sub/raid events, e.g. "£5.00 Super Chat"
    pub event_text: Option<String>,
    pub reply_to: Option<ReplyInfo>,
    /// Loaded from history on join rather than received live
    pub history: bool,
}

#[derive(Clone, Serialize, Debug)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum ChatEvent {
    Message { msg: ChatMessage },
    Delete { channel: String, id: String },
    ClearUser { channel: String, user_id: String },
    ClearChat { channel: String },
    /// A Twitch channel's chat modes (from ROOMSTATE)
    Modes { channel: String, modes: RoomModes },
    Status {
        channel: String,
        /// connecting | connected | waiting | error
        state: String,
        live: Option<bool>,
        viewers: Option<u64>,
        detail: Option<String>,
    },
}

impl ChatMessage {
    pub fn system(platform: Platform, channel: &str, text: impl Into<String>) -> Self {
        let text = text.into();
        ChatMessage {
            id: format!("sys-{}", rand::random::<u64>()),
            platform,
            channel: channel.to_string(),
            ts: chrono::Utc::now().timestamp_millis(),
            author: Author::default(),
            fragments: vec![Fragment::Text { text: text.clone() }],
            text,
            kind: MsgKind::System,
            action: false,
            first_msg: false,
            event_text: None,
            reply_to: None,
            history: false,
        }
    }
}

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RoomModes {
    pub emote_only: bool,
    pub subs_only: bool,
    /// seconds between messages, 0 = off
    pub slow: u64,
    /// minutes someone must have followed for, -1 = off
    pub followers: i64,
    pub unique: bool,
}

impl Default for RoomModes {
    fn default() -> Self {
        RoomModes { emote_only: false, subs_only: false, slow: 0, followers: -1, unique: false }
    }
}

pub fn status(channel: &str, state: &str, live: Option<bool>, detail: Option<String>) -> ChatEvent {
    ChatEvent::Status { channel: channel.to_string(), state: state.to_string(), live, viewers: None, detail }
}
