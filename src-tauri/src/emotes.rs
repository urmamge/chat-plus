//! Third-party emotes (7TV, BTTV, FFZ), Twitch badges, and turning message text into fragments.

use crate::model::{Badge, Fragment};
use parking_lot::RwLock;
use serde_json::Value;
use std::collections::HashMap;

#[derive(Clone)]
pub struct Emote {
    pub url: String,
    pub provider: &'static str,
}

#[derive(Default)]
pub struct Emotes {
    global: RwLock<HashMap<String, Emote>>,
    /// keyed by Twitch room id
    channel: RwLock<HashMap<String, HashMap<String, Emote>>>,
    /// "set/version" -> (title, url)
    badges_global: RwLock<HashMap<String, (String, String)>>,
    /// room id -> "set/version" -> (title, url)
    badges_channel: RwLock<HashMap<String, HashMap<String, (String, String)>>>,
}

async fn get_json(http: &reqwest::Client, url: &str) -> Option<Value> {
    let r = http.get(url).send().await.ok()?;
    if !r.status().is_success() {
        return None;
    }
    r.json().await.ok()
}

fn bttv_list(v: &Value, out: &mut HashMap<String, Emote>) {
    for e in v.as_array().into_iter().flatten() {
        if let (Some(id), Some(code)) = (e["id"].as_str(), e["code"].as_str()) {
            out.insert(code.into(), Emote { url: format!("https://cdn.betterttv.net/emote/{id}/2x"), provider: "bttv" });
        }
    }
}

fn ffz_sets(sets: &Value, out: &mut HashMap<String, Emote>) {
    for (_, set) in sets.as_object().into_iter().flatten() {
        for e in set["emoticons"].as_array().into_iter().flatten() {
            let Some(name) = e["name"].as_str() else { continue };
            let url = e["urls"]["2"].as_str().or(e["urls"]["1"].as_str());
            if let Some(url) = url {
                let url = if url.starts_with("//") { format!("https:{url}") } else { url.to_string() };
                out.insert(name.into(), Emote { url, provider: "ffz" });
            }
        }
    }
}

fn seventv_set(set: &Value, out: &mut HashMap<String, Emote>) {
    for e in set["emotes"].as_array().into_iter().flatten() {
        let Some(name) = e["name"].as_str() else { continue };
        if let Some(host) = e["data"]["host"]["url"].as_str() {
            out.insert(name.into(), Emote { url: format!("https:{host}/2x.webp"), provider: "7tv" });
        }
    }
}

impl Emotes {
    pub async fn load_global(&self, http: &reqwest::Client) {
        let mut map = HashMap::new();
        if let Some(v) = get_json(http, "https://api.betterttv.net/3/cached/emotes/global").await {
            bttv_list(&v, &mut map);
        }
        if let Some(v) = get_json(http, "https://api.frankerfacez.com/v1/set/global").await {
            ffz_sets(&v["sets"], &mut map);
        }
        if let Some(v) = get_json(http, "https://7tv.io/v3/emote-sets/global").await {
            seventv_set(&v, &mut map);
        }
        *self.global.write() = map;
    }

    pub fn has_channel(&self, room_id: &str) -> bool {
        self.channel.read().contains_key(room_id)
    }

    /// Mark a channel as loading so a burst of messages doesn't refetch its emotes.
    pub fn mark_loading(&self, room_id: &str) {
        self.channel.write().entry(room_id.to_string()).or_default();
    }

    pub async fn load_channel(&self, http: &reqwest::Client, room_id: &str) {
        self.mark_loading(room_id);
        let mut map = HashMap::new();
        if let Some(v) = get_json(http, &format!("https://api.frankerfacez.com/v1/room/id/{room_id}")).await {
            ffz_sets(&v["sets"], &mut map);
        }
        if let Some(v) = get_json(http, &format!("https://api.betterttv.net/3/cached/users/twitch/{room_id}")).await {
            bttv_list(&v["channelEmotes"], &mut map);
            bttv_list(&v["sharedEmotes"], &mut map);
        }
        if let Some(v) = get_json(http, &format!("https://7tv.io/v3/users/twitch/{room_id}")).await {
            seventv_set(&v["emote_set"], &mut map);
        }
        self.channel.write().insert(room_id.to_string(), map);
    }

    fn lookup(&self, room_id: Option<&str>, word: &str) -> Option<Emote> {
        if let Some(r) = room_id {
            if let Some(e) = self.channel.read().get(r).and_then(|m| m.get(word)) {
                return Some(e.clone());
            }
        }
        self.global.read().get(word).cloned()
    }

    /// Names of every emote usable in a channel, for tab completion.
    pub fn names(&self, room_id: Option<&str>) -> Vec<String> {
        let mut v: Vec<String> = self.global.read().keys().cloned().collect();
        if let Some(r) = room_id {
            if let Some(m) = self.channel.read().get(r) {
                v.extend(m.keys().cloned());
            }
        }
        v.sort();
        v.dedup();
        v
    }

    // ---- Twitch badges (need a Helix token) ----

    fn parse_badges(v: &Value) -> HashMap<String, (String, String)> {
        let mut out = HashMap::new();
        for set in v["data"].as_array().into_iter().flatten() {
            let Some(set_id) = set["set_id"].as_str() else { continue };
            for ver in set["versions"].as_array().into_iter().flatten() {
                if let (Some(id), Some(url)) = (ver["id"].as_str(), ver["image_url_2x"].as_str()) {
                    let title = ver["title"].as_str().unwrap_or(set_id).to_string();
                    out.insert(format!("{set_id}/{id}"), (title, url.to_string()));
                }
            }
        }
        out
    }

    pub fn set_global_badges(&self, v: &Value) {
        *self.badges_global.write() = Self::parse_badges(v);
    }

    pub fn has_global_badges(&self) -> bool {
        !self.badges_global.read().is_empty()
    }

    pub fn has_channel_badges(&self, room_id: &str) -> bool {
        self.badges_channel.read().contains_key(room_id)
    }

    pub fn set_channel_badges(&self, room_id: &str, v: &Value) {
        self.badges_channel.write().insert(room_id.to_string(), Self::parse_badges(v));
    }

    pub fn twitch_badge(&self, room_id: Option<&str>, set: &str, version: &str) -> Badge {
        let key = format!("{set}/{version}");
        let found = room_id
            .and_then(|r| self.badges_channel.read().get(r).and_then(|m| m.get(&key).cloned()))
            .or_else(|| self.badges_global.read().get(&key).cloned());
        match found {
            Some((title, url)) => Badge { id: set.to_string(), title, url: Some(url) },
            None => Badge { id: set.to_string(), title: set.replace('-', " "), url: None },
        }
    }

    /// Split plain text into text / emote / mention / link fragments.
    pub fn tokenize(&self, room_id: Option<&str>, text: &str, out: &mut Vec<Fragment>, use_emotes: bool) {
        let mut buf = String::new();
        for (i, word) in text.split(' ').enumerate() {
            if i > 0 {
                buf.push(' ');
            }
            if word.is_empty() {
                continue;
            }
            let special = if let Some(e) = use_emotes.then(|| self.lookup(room_id, word)).flatten() {
                Some(Fragment::Emote { name: word.to_string(), url: e.url, provider: e.provider.to_string() })
            } else if word.len() > 1 && word.starts_with('@') {
                Some(Fragment::Mention { text: word.to_string() })
            } else if word.starts_with("http://") || word.starts_with("https://") || (word.starts_with("www.") && word.len() > 6) {
                let url = if word.starts_with("www.") { format!("https://{word}") } else { word.to_string() };
                Some(Fragment::Link { text: word.to_string(), url })
            } else {
                None
            };
            match special {
                Some(f) => {
                    push_text(out, &mut buf);
                    out.push(f);
                }
                None => buf.push_str(word),
            }
        }
        push_text(out, &mut buf);
    }
}

pub fn push_text(out: &mut Vec<Fragment>, buf: &mut String) {
    if !buf.is_empty() {
        out.push(Fragment::Text { text: std::mem::take(buf) });
    }
}
