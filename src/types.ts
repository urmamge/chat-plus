// Shared types for the app window, the settings window and the OBS overlay.

export type Platform = "twitch" | "youtube" | "kick";

export type Fragment =
  | { type: "text"; text: string }
  | { type: "emote"; name: string; url: string; provider: string }
  | { type: "mention"; text: string }
  | { type: "link"; text: string; url: string };

export interface Badge { id: string; title: string; url: string | null }

export interface Author {
  id: string;
  login: string;
  display: string;
  color: string | null;
  badges: Badge[];
  isMod: boolean;
  isBroadcaster: boolean;
}

/** Things from Twitch's activity feed that don't come through chat (eventsub.rs). */
export type ActivityKind = "follow" | "redemption" | "hypeTrain" | "shoutout" | "charity" | "powerUp";
export const ACTIVITY: Record<ActivityKind, string> = {
  follow: "Follows",
  redemption: "Channel point redemptions and emote unlocks",
  hypeTrain: "Hype trains",
  shoutout: "Shoutouts you get",
  charity: "Charity donations",
  powerUp: "Power-ups that don't post a message (celebrations, custom ones)",
};
export const isActivity = (k: MsgKind): k is ActivityKind => k in ACTIVITY;

export type MsgKind = "chat" | "paid" | "sub" | "raid" | "announcement" | "system" | ActivityKind;

export interface ChatMessage {
  id: string;
  platform: Platform;
  channel: string;
  ts: number;
  author: Author;
  fragments: Fragment[];
  text: string;
  kind: MsgKind;
  action: boolean;
  firstMsg: boolean;
  eventText: string | null;
  replyTo: { id: string; author: string; text: string } | null;
  history: boolean;
  // set in the app
  deleted?: boolean;
  highlight?: boolean;
  error?: boolean;
}

export type ChatEvent =
  | { type: "message"; msg: ChatMessage }
  | { type: "delete"; channel: string; id: string }
  | { type: "clearUser"; channel: string; userId: string }
  | { type: "clearChat"; channel: string }
  | { type: "modes"; channel: string; modes: RoomModes }
  | { type: "status"; channel: string; state: string; live: boolean | null; viewers: number | null; detail: string | null };

/** A Twitch channel's chat modes. slow: seconds (0 = off); followers: minutes (-1 = off). */
export interface RoomModes { emoteOnly: boolean; subsOnly: boolean; slow: number; followers: number; unique: boolean }

export interface ChannelRef { platform: Platform; name: string }
export interface Split { id: string; channels: ChannelRef[] }
export interface Tab { id: string; name: string; splits: Split[] }

export interface OverlayProfile {
  id: string;
  name: string;
  tabId: string;
  platforms: Record<Platform, boolean>;
  background: "transparent" | "solid" | "bubble";
  bgColor: string;
  bgOpacity: number;
  font: string;
  fontSize: number;
  fontWeight: number;
  textColor: string;
  outline: "shadow" | "outline" | "none";
  nameColor: "user" | "platform" | "fixed";
  fixedNameColor: string;
  layout: "inline" | "stacked";
  showIcons: boolean;
  showBadges: boolean;
  showEmotes: boolean;
  showTimestamps: boolean;
  hideAfter: number;
  maxMessages: number;
  animation: "slide" | "fade" | "none";
  newestAt: "bottom" | "top";
  align: "left" | "right";
  hideBots: boolean;
  bots: string;
  hideCommands: boolean;
  hideLinks: boolean;
  blockedWords: string;
  showEvents: boolean;
  /** Off by default: a stream of follows takes over an overlay fast. */
  showFollows: boolean;
  showPinned: boolean;
  pinPosition: "top" | "bottom";
  customIcons: Record<Platform, string>;
  customCss: string;
}

export interface Settings {
  version: 1;
  tabs: Tab[];
  activeTab: string;
  general: {
    chatWidth: number;
    fontSize: number;
    timestamps: boolean;
    logging: boolean;
    thirdPartyEmotes: boolean;
    sendToAllByDefault: boolean;
    alwaysOnTop: boolean;
    /** The chatter list opens beside the chats instead of in place of the chat it's for. */
    chattersBeside: boolean;
    checkUpdates: boolean;
  };
  highlights: {
    words: string;
    firstTime: boolean;
    ignoredUsers: string;
    ignoredPhrases: string;
  };
  accounts: { twitchClientId: string; youtubeClientId: string; youtubeClientSecret: string };
  /** Which activity feed events show in the chat */
  activity: Record<ActivityKind, boolean>;
  overlays: OverlayProfile[];
  overlayPort: number;
}

export const uid = () => Math.random().toString(36).slice(2, 10);

export function defaultOverlay(tabId: string, name = "Main stream"): OverlayProfile {
  return {
    id: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || uid(),
    name,
    tabId,
    platforms: { twitch: true, youtube: true, kick: true },
    background: "transparent",
    bgColor: "#000000",
    bgOpacity: 0.55,
    font: "Nunito",
    fontSize: 22,
    fontWeight: 800,
    textColor: "#ffffff",
    outline: "shadow",
    nameColor: "user",
    fixedNameColor: "#ffffff",
    layout: "inline",
    showIcons: true,
    showBadges: true,
    showEmotes: true,
    showTimestamps: false,
    hideAfter: 30,
    maxMessages: 12,
    animation: "slide",
    newestAt: "bottom",
    align: "left",
    hideBots: true,
    bots: "nightbot\nstreamelements\nstreamlabs\nmoobot\nfossabot\nsery_bot\nwizebot",
    hideCommands: true,
    hideLinks: false,
    blockedWords: "",
    showEvents: true,
    showFollows: false,
    showPinned: true,
    pinPosition: "top",
    customIcons: { twitch: "", youtube: "", kick: "" },
    customCss: "",
  };
}

export function defaultSettings(): Settings {
  return {
    version: 1,
    tabs: [],
    activeTab: "",
    general: { chatWidth: 340, fontSize: 13, timestamps: true, logging: true, thirdPartyEmotes: true, sendToAllByDefault: true, alwaysOnTop: false, chattersBeside: false, checkUpdates: true },
    highlights: { words: "", firstTime: true, ignoredUsers: "", ignoredPhrases: "" },
    accounts: { twitchClientId: "", youtubeClientId: "", youtubeClientSecret: "" },
    activity: { follow: true, redemption: true, hypeTrain: true, shoutout: true, charity: true, powerUp: true },
    overlays: [],
    overlayPort: 8787,
  };
}

/** Fill in any keys missing from saved settings (older versions, hand edits). */
export function withDefaults(s: Partial<Settings> | null): Settings {
  const d = defaultSettings();
  if (!s || typeof s !== "object") return d;
  const out: Settings = {
    ...d,
    ...s,
    general: { ...d.general, ...(s.general ?? {}) },
    highlights: { ...d.highlights, ...(s.highlights ?? {}) },
    accounts: { ...d.accounts, ...(s.accounts ?? {}) },
    activity: { ...d.activity, ...(s.activity ?? {}) },
  } as Settings;
  out.tabs = Array.isArray(s.tabs) ? s.tabs : [];
  out.overlays = (Array.isArray(s.overlays) ? s.overlays : []).map((o) => ({
    ...defaultOverlay(o.tabId ?? ""),
    ...o,
    platforms: { ...defaultOverlay("").platforms, ...(o.platforms ?? {}) },
    customIcons: { ...defaultOverlay("").customIcons, ...(o.customIcons ?? {}) },
  }));
  return out;
}

export const PLATFORMS: Record<Platform, { label: string; color: string; fg: string; letter: string }> = {
  twitch: { label: "Twitch", color: "#9147ff", fg: "#ffffff", letter: "T" },
  youtube: { label: "YouTube", color: "#e62117", fg: "#ffffff", letter: "Y" },
  kick: { label: "Kick", color: "#53fc18", fg: "#0e0e10", letter: "K" },
};

export function channelKey(c: ChannelRef): string {
  return `${c.platform}:${c.platform === "twitch" ? c.name.toLowerCase() : c.name}`;
}

export function channelLabel(c: ChannelRef): string {
  if (c.platform === "youtube" && c.name.startsWith("v:")) return `video ${c.name.slice(2)}`;
  return c.name;
}

/** Accepts a name, @handle or a pasted URL and returns the channel it points to. */
export function parseChannel(platform: Platform, input: string): ChannelRef | null {
  let s = input.trim();
  if (!s) return null;
  if (platform === "twitch") {
    const m = s.match(/twitch\.tv\/([A-Za-z0-9_]+)/);
    if (m) s = m[1];
    s = s.replace(/^[#@]/, "").toLowerCase();
    return /^[a-z0-9_]{2,25}$/.test(s) ? { platform, name: s } : null;
  }
  if (platform === "youtube") {
    let m = s.match(/(?:v=|youtu\.be\/|\/live\/)([A-Za-z0-9_-]{11})/);
    if (m) return { platform, name: `v:${m[1]}` };
    m = s.match(/youtube\.com\/(@[^/?#]+)/);
    if (m) return { platform, name: decodeURIComponent(m[1]) };
    m = s.match(/(UC[A-Za-z0-9_-]{22})/);
    if (m) return { platform, name: m[1] };
    if (!s.startsWith("@")) s = "@" + s;
    return /^@[^\s/]+$/.test(s) ? { platform, name: s } : null;
  }
  const m = s.match(/kick\.com\/([A-Za-z0-9_-]+)/);
  return { platform, name: (m ? m[1] : s).toLowerCase() };
}

function hash(s: string) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}

/** Colours readable on a dark background. Dark user colours get lifted like Chatterino does. */
export function readableColor(color: string | null, seed: string): string {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return `hsl(${hash(seed) % 360} 70% 68%)`;
  const r = parseInt(color.slice(1, 3), 16), g = parseInt(color.slice(3, 5), 16), b = parseInt(color.slice(5, 7), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  if (lum >= 0.45) return color;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0;
  if (max !== min) {
    const d = max - min;
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h = Math.round(h * 60);
    if (h < 0) h += 360;
  }
  return `hsl(${h} 80% 66%)`;
}

export function lines(s: string): string[] {
  return s.split(/\r?\n/).map((l) => l.trim().toLowerCase()).filter(Boolean);
}
