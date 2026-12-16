// The main chat window: tabs, splits, sending, user cards and moderation.

import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { currentMonitor, getCurrentWindow, LogicalPosition, LogicalSize } from "@tauri-apps/api/window";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { el, platformIcon, renderMessage, RenderOpts } from "./render";
import {
  ChannelRef, channelKey, channelLabel, ChatEvent, ChatMessage, lines, parseChannel, Platform, PLATFORMS,
  Settings, Split, Tab, uid, withDefaults, defaultOverlay, RoomModes, isActivity,
} from "./types";
import { STREAM } from "./edition";
import { iconBtn, tbBrand, windowControls } from "./titlebar";
import { ChattersPanel, chattersPanel, Person } from "./chatters";
import { CardTarget, cardLabel } from "./usercard";
import { updateBar, watchForUpdates } from "./update";

type Accounts = { twitch: string | null; youtube: string | null };
type Status = { state: string; live: boolean | null; viewers: number | null; detail: string | null };

interface SplitView {
  split: Split;
  root: HTMLElement;
  list: HTMLElement;
  header: HTMLElement;
  pill: HTMLElement;
  input: HTMLInputElement;
  replyBar: HTMLElement;
  chips: HTMLElement;
  searchBox: HTMLInputElement;
  keys: Set<string>;
  atBottom: boolean;
  pending: number;
  reply: ChatMessage | null;
  targets: Set<string>;
  filter: string;
  history: string[];
  histIdx: number;
  comp: { start: number; end: number; list: string[]; idx: number } | null;
}

const MAX_BUFFER = 1000;
const MAX_DOM = 500;

let S: Settings;
let accounts: Accounts = { twitch: null, youtube: null };
const buffers = new Map<string, ChatMessage[]>();
const byId = new Map<string, ChatMessage>();
const statuses = new Map<string, Status>();
const modes = new Map<string, RoomModes>();
const unread = new Map<string, number>();
const chatters = new Map<string, Map<string, string>>();
const emoteCache = new Map<string, string[]>();
let views: SplitView[] = [];
let focused: SplitView | null = null;
let overlayClients = 0;
let pinned: ChatMessage | null = null;
const app = document.getElementById("app")!;
/** Docked in the media player: one chat for one stream, no title bar, tabs or status bar. */
let dock: ChannelRef | null = null;
/** Running inside an OBS browser dock (obs.html), not a Chat+ window. */
const obs = !!(window as unknown as { __CHATPLUS_OBS__?: boolean }).__CHATPLUS_OBS__;
/** Tells the user card windows this page opened apart from other Chat+ pages (window, OBS dock). */
const origin = uid();
/** The open chatter list, and the split it was opened from. */
let chPanel: { panel: ChattersPanel; splitId: string } | null = null;
const CHATTERS_WIDTH = 260;
let realTabs: Tab[] = [];
let realActive = "";

/** In a docked chat, `S.tabs` holds just the docked channel; the user's real tabs are kept aside. */
function applyDock() {
  if (!dock) return;
  realTabs = S.tabs;
  realActive = S.activeTab;
  S.tabs = [{ id: "dock", name: channelLabel(dock), splits: [{ id: "dock", channels: [dock] }] }];
  S.activeTab = "dock";
}

// ---------------------------------------------------------------- settings

let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  const settings = dock ? { ...S, tabs: realTabs, activeTab: realActive } : S;
  saveTimer = window.setTimeout(() => invoke("save_settings", { settings }).catch(console.error), 250);
}

const activeTab = (): Tab | undefined => S.tabs.find((t) => t.id === S.activeTab) ?? S.tabs[0];

function syncChannels() {
  const keys = new Set<string>();
  for (const t of S.tabs) for (const sp of t.splits) for (const c of sp.channels) keys.add(channelKey(c));
  invoke("sync_channels", { keys: [...keys] });
}

const opts = (): RenderOpts => ({
  timestamps: S.general.timestamps,
  icons: true,
  badges: true,
  thirdPartyEmotes: S.general.thirdPartyEmotes,
  nameMode: "user",
});

// ---------------------------------------------------------------- incoming chat

function myNames(): string[] {
  const n: string[] = [];
  if (accounts.twitch) n.push(accounts.twitch.toLowerCase());
  if (accounts.youtube) n.push(accounts.youtube.toLowerCase().replace(/^@/, ""));
  return n;
}

function isIgnored(m: ChatMessage): boolean {
  const users = lines(S.highlights.ignoredUsers);
  if (users.includes(m.author.login.toLowerCase()) || users.includes(m.author.display.toLowerCase())) return true;
  const text = m.text.toLowerCase();
  return lines(S.highlights.ignoredPhrases).some((p) => text.includes(p));
}

function isHighlight(m: ChatMessage): boolean {
  if (m.kind === "system" || isActivity(m.kind)) return false;
  const text = m.text.toLowerCase();
  const words = [...myNames(), ...lines(S.highlights.words)];
  return words.some((w) => w && (text.includes("@" + w) || new RegExp(`(^|\\W)${w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\W|$)`).test(text)));
}

function bufferOf(key: string) {
  let b = buffers.get(key);
  if (!b) buffers.set(key, (b = []));
  return b;
}

function onMessage(m: ChatMessage) {
  // Joining fetches recent history while live chat is already coming in, so the newest few
  // can arrive twice.
  if (m.id && byId.has(m.id)) return;
  if (isActivity(m.kind) && !S.activity[m.kind]) return;
  if (isIgnored(m)) return;
  m.highlight = isHighlight(m);
  const b = bufferOf(m.channel);
  b.push(m);
  byId.set(m.id, m);
  if (b.length > MAX_BUFFER) byId.delete(b.shift()!.id);
  if (m.author.display) {
    let c = chatters.get(m.channel);
    if (!c) chatters.set(m.channel, (c = new Map()));
    c.delete(m.author.login.toLowerCase());
    c.set(m.author.login.toLowerCase(), m.author.display);
    if (c.size > 400) c.delete(c.keys().next().value!);
  }
  chPanel?.panel.onMessage(m);
  let shown = false;
  for (const v of views) if (v.keys.has(m.channel)) {
    append(v, m);
    shown = true;
  }
  if (!m.history && m.kind !== "system") {
    let changed = false;
    for (const t of S.tabs) {
      if (t.id === activeTab()?.id && shown) continue;
      if (t.splits.some((sp) => sp.channels.some((c) => channelKey(c) === m.channel))) {
        unread.set(t.id, (unread.get(t.id) ?? 0) + 1);
        changed = true;
      }
    }
    if (changed) renderTabs();
  }
}

function markDeleted(sel: (m: ChatMessage) => boolean, channel: string) {
  for (const m of buffers.get(channel) ?? []) if (sel(m)) {
    m.deleted = true;
    document.querySelectorAll(`.msg[data-id="${CSS.escape(m.id)}"]`).forEach((n) => n.classList.add("deleted"));
  }
}

function onEvent(ev: ChatEvent) {
  switch (ev.type) {
    case "message": return onMessage(ev.msg);
    case "delete": return markDeleted((m) => m.id === ev.id, ev.channel);
    case "clearUser": return markDeleted((m) => m.author.id === ev.userId, ev.channel);
    case "clearChat": return onMessage(system(ev.channel, "Chat was cleared by a moderator"));
    case "modes":
      modes.set(ev.channel, ev.modes);
      for (const v of views) if (v.keys.has(ev.channel)) renderHeader(v);
      return;
    case "status": {
      const prev = statuses.get(ev.channel);
      statuses.set(ev.channel, {
        state: ev.state,
        live: ev.live ?? prev?.live ?? null,
        viewers: ev.viewers ?? (ev.live === false ? null : prev?.viewers ?? null),
        detail: ev.detail,
      });
      for (const v of views) if (v.keys.has(ev.channel)) renderHeader(v);
      renderStatusBar();
      renderTabs();
    }
  }
}

function system(channel: string, text: string, error = false): ChatMessage {
  return {
    id: "local-" + uid(), platform: channel.split(":")[0] as Platform, channel, ts: Date.now(),
    author: { id: "", login: "", display: "", color: null, badges: [], isMod: false, isBroadcaster: false },
    fragments: [], text, kind: "system", action: false, firstMsg: false, eventText: null, replyTo: null, history: false, error,
  };
}

function localNote(v: SplitView, text: string, error = true) {
  const m = system([...v.keys][0] ?? "twitch:", text, error);
  byId.set(m.id, m);
  append(v, m);
}

// ---------------------------------------------------------------- splits

function append(v: SplitView, m: ChatMessage) {
  if (v.filter && !(`${m.author.display} ${m.text}`.toLowerCase().includes(v.filter))) return;
  const node = renderMessage(m, opts());
  // History from several channels arrives one channel at a time; slot it in by time.
  let after = v.list.lastElementChild as HTMLElement | null;
  if (m.history) while (after && Number(after.dataset.ts) > m.ts) after = after.previousElementSibling as HTMLElement | null;
  if (after === v.list.lastElementChild) v.list.append(node);
  else if (after) after.after(node);
  else v.list.prepend(node);
  while (v.list.childElementCount > MAX_DOM) v.list.firstElementChild!.remove();
  if (v.atBottom) toBottom(v);
  else if (!m.history) {
    v.pending++;
    updatePill(v);
  }
}

function toBottom(v: SplitView) {
  v.list.scrollTop = v.list.scrollHeight;
}

// Scrolled up = paused: new messages stop pulling the view down until you're back at the bottom.
function updatePill(v: SplitView) {
  v.pill.hidden = v.atBottom;
  v.pill.textContent = v.pending
    ? `Chat paused · ${v.pending} new message${v.pending === 1 ? "" : "s"} ↓`
    : "Chat paused · back to latest ↓";
}

function rebuild(v: SplitView) {
  v.list.replaceChildren();
  const all = [...v.keys].flatMap((k) => buffers.get(k) ?? []).sort((a, b) => a.ts - b.ts);
  const frag = document.createDocumentFragment();
  const o = opts();
  for (const m of all.slice(-300)) {
    if (v.filter && !(`${m.author.display} ${m.text}`.toLowerCase().includes(v.filter))) continue;
    frag.append(renderMessage(m, o));
  }
  v.list.append(frag);
  v.atBottom = true;
  v.pending = 0;
  v.pill.hidden = true;
  toBottom(v); // no-op until the split is in the page; renderAll and the ResizeObserver redo it
}

const signedIn = (p: Platform) => (p === "twitch" ? !!accounts.twitch : p === "youtube" ? !!accounts.youtube : false);

function splitTitle(sp: Split): string {
  const names = sp.channels.map((c) => channelLabel(c).replace(/^@/, ""));
  return new Set(names.map((n) => n.toLowerCase())).size === 1 ? names[0] : sp.channels.map(channelLabel).join(" + ");
}



function describeModes(m: RoomModes): string[] {
  const out: string[] = [];
  if (m.emoteOnly) out.push("Emote only");
  if (m.subsOnly) out.push("Subscribers only");
  if (m.slow > 0) out.push(`Slow mode ${duration(m.slow)}`);
  if (m.followers >= 0) out.push(m.followers === 0 ? "Followers only" : `Followers only (${duration(m.followers * 60)})`);
  if (m.unique) out.push("Unique chat");
  return out;
}

function renderHeader(v: SplitView) {
  const h = v.header;
  h.replaceChildren();
  const title = el("button", "split-title", splitTitle(v.split) || "empty");
  title.title = "Edit the channels in this chat";
  if (!dock) title.onclick = () => channelDialog({ mode: "edit", split: v.split });
  else title.title = "";
  h.append(title);
  let total = 0;
  let counted = 0;
  for (const c of v.split.channels) {
    const st = statuses.get(channelKey(c));
    if (st?.viewers != null && st.live !== false && st.state !== "error") {
      total += st.viewers;
      counted++;
    }
    const chip = el("span", "chip");
    chip.append(platformIcon(c.platform));
    // Just the logo, plus the viewer count when it's known.
    const label = st?.state === "error" ? "!" : st?.viewers != null && st.live !== false ? compact(st.viewers) : "";
    if (label) chip.append(label);
    else chip.classList.add("bare");
    const state = !st || st.state === "connecting" ? "connecting" : st.state === "error" ? "problem" : st.live === false ? "offline" : st.live ? "live" : "connected";
    chip.title = `${PLATFORMS[c.platform].label} · ${channelLabel(c)} · ${state}${st?.detail ? ` · ${st.detail}` : ""}`;
    if (st?.state === "error") chip.classList.add("err");
    if (st?.live === false || !st || st.state === "connecting") chip.classList.add("dim");
    h.append(chip);
  }
  // A combined count when more than one channel here reports viewers.
  if (counted > 1) {
    const sum = el("span", "chip viewers-total", `${compact(total)} total`);
    sum.title = `${total.toLocaleString()} viewers across this chat's streams`;
    h.append(sum);
  }
  h.append(el("span", "grow"));
  h.append(iconBtn("search", "Search this chat (Ctrl+F)", () => toggleSearch(v)));
  const twitch = v.split.channels.filter((c) => c.platform === "twitch");
  if (twitch.length) {
    const active = twitch.flatMap((c) => describeModes(modes.get(channelKey(c)) ?? defaultModes()));
    const b = iconBtn("modes", active.length ? `Chat modes: ${active.join(", ")}` : "Chat modes (emote only, slow mode…)", () => {
      const r = b.getBoundingClientRect();
      modesMenu(v, twitch, r.left, r.bottom + 4);
    });
    if (active.length) b.classList.add("on");
    h.append(b);
  }
  const users = iconBtn("users", chPanel?.splitId === v.split.id ? "Close the chatter list" : "Chatter list", () => openChatters(v));
  if (chPanel?.splitId === v.split.id) users.classList.add("on");
  h.append(users);
  if (dock) {
    h.append(iconBtn("close", "Close chat", () => invoke("dock_close")));
    return;
  }
  h.append(iconBtn("plus", "Open another chat beside this one", () => channelDialog({ mode: "split" })));
  if ((activeTab()?.splits.length ?? 0) > 1) h.append(iconBtn("close", "Close this chat", () => closeSplit(v.split)));
}

const defaultModes = (): RoomModes => ({ emoteOnly: false, subsOnly: false, slow: 0, followers: -1, unique: false });

function modesMenu(v: SplitView, channels: ChannelRef[], x: number, y: number) {
  const menu = el("div", "menu modes-menu");
  const set = (key: string, mode: string, value: boolean | number) => {
    closePopups();
    invoke("set_chat_mode", { channel: key, mode, value }).catch((e) => localNote(v, String(e)));
  };
  for (const c of channels) {
    const key = channelKey(c);
    const m = modes.get(key) ?? defaultModes();
    if (channels.length > 1) menu.append(el("div", "menu-head", channelLabel(c)));
    const toggle = (label: string, on: boolean, mode: string) => {
      const b = el("button", on ? "checked" : "", label);
      b.setAttribute("role", "menuitemcheckbox");
      b.setAttribute("aria-checked", String(on));
      b.onclick = () => set(key, mode, !on);
      menu.append(b);
    };
    toggle("Emote only", m.emoteOnly, "emote");
    toggle("Subscribers only", m.subsOnly, "subs");
    toggle("Unique chat (no repeated messages)", m.unique, "unique");
    const pick = (label: string, current: number, off: number, options: [string, number][], mode: string) => {
      const row = el("label", "menu-row");
      row.append(el("span", current !== off ? "on" : "", label));
      const sel = el("select");
      for (const [l, val] of options) sel.append(Object.assign(el("option", "", l), { value: String(val) }));
      if (!options.some(([, val]) => val === current)) sel.append(Object.assign(el("option", "", String(current)), { value: String(current) }));
      sel.value = String(current);
      sel.onchange = () => set(key, mode, Number(sel.value));
      row.append(sel);
      menu.append(row);
    };
    pick("Slow mode", m.slow, 0, [["Off", 0], ["3s", 3], ["5s", 5], ["10s", 10], ["20s", 20], ["30s", 30], ["1m", 60], ["2m", 120]], "slow");
    pick("Followers only", m.followers, -1, [["Off", -1], ["Any follower", 0], ["10m", 10], ["30m", 30], ["1h", 60], ["1d", 1440], ["1w", 10080], ["1 month", 43200], ["3 months", 129600]], "followers");
  }
  if (!accounts.twitch) menu.append(el("div", "muted menu-note", "Sign in to Twitch to change these."));
  popupAt(menu, x, y);
}

function compact(n: number) {
  return n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + "k" : String(n);
}

function toggleSearch(v: SplitView, on?: boolean) {
  const show = on ?? v.searchBox.hidden;
  v.searchBox.hidden = !show;
  if (show) v.searchBox.focus();
  else if (v.filter) {
    v.filter = "";
    v.searchBox.value = "";
    rebuild(v);
  }
}

function renderChips(v: SplitView) {
  v.chips.replaceChildren();
  const multi = v.split.channels.length > 1;
  if (v.reply) {
    const r = v.reply;
    const lab = el("span", "send-note");
    lab.append("Replying to ", Object.assign(el("strong", "", r.author.display), {}), multi ? `, so this goes to ${PLATFORMS[r.platform].label} only ` : " ");
    const cancel = el("button", "linkish", "cancel");
    cancel.onclick = () => setReply(v, null);
    lab.append(cancel);
    v.chips.append(lab);
  }
  // A reply goes to the replied-to platform, so that's the one that needs an account.
  const needs = v.reply ? v.reply.platform : multi ? undefined : v.split.channels[0]?.platform;
  if (needs && !signedIn(needs)) {
    const note = el("span", "send-note");
    const a = el("button", "linkish", `Sign in to ${PLATFORMS[needs].label}`);
    a.onclick = () => openSettings("accounts");
    note.append("Reading without an account. ", a, " to chat.");
    v.chips.append(note);
  }
  if (!multi) {
    v.chips.hidden = !v.chips.childElementCount;
    return;
  }
  if (multi) {
    if (!v.reply) v.chips.append(el("span", "send-note", "Send to"));
    const samePlatformTwice = new Set(v.split.channels.map((c) => c.platform)).size < v.split.channels.length;
    for (const c of v.split.channels) {
      const k = channelKey(c);
      const can = signedIn(c.platform) && c.platform !== "kick";
      const replyLocked = !!v.reply && v.reply.channel !== k;
      const on = v.reply ? v.reply.channel === k : v.targets.has(k);
      const b = el("button", `send-chip pc-${c.platform}${on && can ? " on" : ""}${!can ? " off" : ""}`);
      b.textContent = PLATFORMS[c.platform].label + (samePlatformTwice ? ` ${channelLabel(c)}` : "") + (on && can ? " ✓" : "");
      b.disabled = replyLocked;
      if (!can) b.title = `Sign in to ${PLATFORMS[c.platform].label} to send here`;
      b.onclick = () => {
        if (!can) return openSettings("accounts");
        v.targets.has(k) ? v.targets.delete(k) : v.targets.add(k);
        renderChips(v);
      };
      v.chips.append(b);
    }
  }
  v.chips.hidden = false;
}

function setReply(v: SplitView, m: ChatMessage | null) {
  v.reply = m;
  renderChips(v);
  if (m) v.input.focus();
}

function makeView(sp: Split): SplitView {
  const root = el("section", "split");
  root.style.flexBasis = `${S.general.chatWidth}px`;
  const header = el("div", "split-head");
  const searchBox = el("input", "search");
  searchBox.placeholder = "Search messages and names…";
  searchBox.hidden = true;
  const list = el("div", "list");
  const pill = el("button", "pill");
  pill.hidden = true;
  const chips = el("div", "chips");
  const replyBar = el("div", "reply-bar");
  const box = el("div", "input-box");
  const input = el("input", "chat-input");
  input.placeholder = "Send a message…";
  input.setAttribute("aria-label", "Message");
  input.maxLength = 500;
  const count = el("span", "count", "");
  box.append(input, count);
  const foot = el("div", "split-foot");
  foot.append(chips, box);
  root.append(header, searchBox, list, pill, foot);

  const keys = new Set(sp.channels.map(channelKey));
  const targets = new Set(S.general.sendToAllByDefault ? [...keys] : [...keys].slice(0, 1));
  const v: SplitView = {
    split: sp, root, list, header, pill, input, replyBar, chips, searchBox, keys,
    atBottom: true, pending: 0, reply: null, targets, filter: "", history: [], histIdx: -1, comp: null,
  };

  list.addEventListener("scroll", () => {
    v.atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
    if (v.atBottom) v.pending = 0;
    updatePill(v);
  });
  pill.onclick = () => {
    v.atBottom = true;
    v.pending = 0;
    updatePill(v);
    toBottom(v);
  };
  // Stay pinned to the bottom while the list gets its first size, the window resizes,
  // or emotes/badges finish loading and push the content taller.
  new ResizeObserver(() => v.atBottom && toBottom(v)).observe(list);
  list.addEventListener("load", () => v.atBottom && toBottom(v), true);
  list.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const msgEl = t.closest(".msg") as HTMLElement | null;
    if (!msgEl) return;
    const m = byId.get(msgEl.dataset.id!);
    if (!m) return;
    if (t.classList.contains("name")) userCard(v, m);
    else if (t.classList.contains("mention")) {
      insertText(v, t.textContent + " ");
    }
  });
  list.addEventListener("contextmenu", (e) => {
    const msgEl = (e.target as HTMLElement).closest(".msg") as HTMLElement | null;
    const m = msgEl && byId.get(msgEl.dataset.id!);
    // Nothing to reply to or pin on activity lines, they aren't real chat messages.
    if (!m || m.kind === "system" || isActivity(m.kind)) return;
    e.preventDefault();
    messageMenu(v, m, e.clientX, e.clientY);
  });
  searchBox.addEventListener("input", () => {
    v.filter = searchBox.value.trim().toLowerCase();
    rebuild(v);
  });
  searchBox.addEventListener("keydown", (e) => {
    if (e.key === "Escape") toggleSearch(v, false);
  });
  input.addEventListener("focus", () => (focused = v));
  input.addEventListener("input", () => {
    count.textContent = input.value.length > 400 ? `${input.value.length}/500` : "";
  });
  input.addEventListener("keydown", (e) => onInputKey(v, e));
  root.addEventListener("mousedown", () => (focused = v));

  renderHeader(v);
  renderChips(v);
  rebuild(v);
  return v;
}

function closeSplit(sp: Split) {
  const t = activeTab();
  if (!t) return;
  t.splits = t.splits.filter((s) => s !== sp);
  if (!t.splits.length) S.tabs = S.tabs.filter((x) => x !== t);
  save();
  syncChannels();
  renderAll();
}

// ---------------------------------------------------------------- input, completion, commands

function insertText(v: SplitView, s: string) {
  const i = v.input;
  const pos = i.selectionStart ?? i.value.length;
  i.value = i.value.slice(0, pos) + s + i.value.slice(i.selectionEnd ?? pos);
  i.focus();
  i.selectionStart = i.selectionEnd = pos + s.length;
}

async function complete(v: SplitView, back: boolean) {
  const i = v.input;
  if (!v.comp) {
    const pos = i.selectionStart ?? i.value.length;
    const before = i.value.slice(0, pos);
    const word = before.match(/(\S+)$/)?.[1];
    if (!word) return;
    let list: string[] = [];
    if (word.startsWith(":") && word.length > 1) {
      const names: string[] = [];
      for (const k of v.keys) if (k.startsWith("twitch:")) {
        if (!emoteCache.has(k)) emoteCache.set(k, await invoke<string[]>("emote_names", { channel: k }));
        names.push(...emoteCache.get(k)!);
      }
      const p = word.slice(1).toLowerCase();
      list = [...new Set(names)].filter((n) => n.toLowerCase().startsWith(p));
    } else {
      const at = word.startsWith("@");
      const p = word.replace(/^@/, "").toLowerCase();
      const names: string[] = [];
      for (const k of v.keys) names.push(...[...(chatters.get(k)?.values() ?? [])].reverse());
      list = [...new Set(names)].filter((n) => n.toLowerCase().startsWith(p)).map((n) => (at ? "@" : "") + n);
    }
    if (!list.length) return;
    v.comp = { start: pos - word.length, end: pos, list, idx: back ? list.length - 1 : 0 };
  } else {
    const n = v.comp.list.length;
    v.comp.idx = (v.comp.idx + (back ? -1 : 1) + n) % n;
  }
  const c = v.comp;
  const word = c.list[c.idx] + " ";
  i.value = i.value.slice(0, c.start) + word + i.value.slice(c.end);
  c.end = c.start + word.length;
  i.selectionStart = i.selectionEnd = c.end;
}

function onInputKey(v: SplitView, e: KeyboardEvent) {
  if (e.key === "Tab") {
    e.preventDefault();
    complete(v, e.shiftKey);
    return;
  }
  v.comp = null;
  if (e.key === "Enter") {
    e.preventDefault();
    send(v);
  } else if (e.key === "Escape") {
    if (v.reply) setReply(v, null);
  } else if (e.key === "ArrowUp" && v.history.length) {
    e.preventDefault();
    v.histIdx = Math.min(v.history.length - 1, v.histIdx + 1);
    v.input.value = v.history[v.history.length - 1 - v.histIdx];
  } else if (e.key === "ArrowDown" && v.histIdx >= 0) {
    e.preventDefault();
    v.histIdx--;
    v.input.value = v.histIdx < 0 ? "" : v.history[v.history.length - 1 - v.histIdx];
  }
}

function findUser(channel: string, name: string): ChatMessage | undefined {
  const n = name.replace(/^@/, "").toLowerCase();
  const b = buffers.get(channel) ?? [];
  for (let i = b.length - 1; i >= 0; i--) {
    const a = b[i].author;
    if (a.login.toLowerCase() === n || a.display.toLowerCase() === n) return b[i];
  }
}

const COMMANDS: Record<string, string> = { ban: "ban", unban: "unban", timeout: "timeout", mod: "mod", unmod: "unmod", vip: "vip", unvip: "unvip" };

function sendTargets(v: SplitView): string[] {
  if (v.reply) return signedIn(v.reply.platform) ? [v.reply.channel] : [];
  const all = v.split.channels.filter((c) => signedIn(c.platform)).map(channelKey);
  return v.split.channels.length === 1 ? all : all.filter((k) => v.targets.has(k));
}

async function send(v: SplitView) {
  const text = v.input.value.trim();
  if (!text) return;
  const targets = sendTargets(v);
  if (text.startsWith("/")) {
    const [cmd, who, arg] = text.slice(1).split(/\s+/);
    if (cmd === "clear") {
      v.list.replaceChildren();
      v.input.value = "";
      return;
    }
    const action = COMMANDS[cmd?.toLowerCase()];
    if (!action) return localNote(v, `Unknown command /${cmd}. Try /ban, /unban, /timeout, /mod, /unmod, /vip, /unvip or /clear.`);
    if (!who) return localNote(v, `Usage: /${cmd} <name>${cmd === "timeout" ? " [seconds]" : ""}`);
    v.input.value = "";
    for (const k of targets.length ? targets : [...v.keys]) {
      const m = findUser(k, who);
      if (!m) {
        localNote(v, `${who} hasn't chatted in ${k.replace(":", " ")} recently, so Chat+ can't find them.`);
        continue;
      }
      invoke("mod_action", { channel: k, action, userId: m.author.id, messageId: null, messageText: null, seconds: arg ? Number(arg) : null })
        .then(() => localNote(v, `Done: /${cmd} ${m.author.display} (${PLATFORMS[m.platform].label})`, false))
        .catch((e) => localNote(v, String(e)));
    }
    return;
  }
  if (!targets.length) {
    return localNote(v, "You're not signed in to any platform in this chat. Open Settings → Accounts to sign in.");
  }
  const reply = v.reply;
  v.history.push(text);
  v.histIdx = -1;
  v.input.value = "";
  setReply(v, null);
  const sent = await Promise.all(
    targets.map((channel) =>
      invoke("send_message", {
        channel,
        text,
        replyTo: reply && reply.platform === "twitch" ? reply.id : null,
        replyAuthor: reply ? reply.author.display : null,
      }).then(
        () => true,
        (e) => (localNote(v, `${PLATFORMS[channel.split(":")[0] as Platform].label}: ${e}`), false),
      ),
    ),
  );
  // Nothing went anywhere: give the text (and the reply) back rather than losing it.
  if (!sent.some(Boolean) && !v.input.value) {
    v.input.value = text;
    setReply(v, reply);
  }
}

// ---------------------------------------------------------------- menus, user card, pinning

function closePopups() {
  document.querySelectorAll(".popup, .backdrop").forEach((n) => n.remove());
}

function popupAt(node: HTMLElement, x: number, y: number) {
  closePopups();
  const back = el("div", "backdrop clear");
  back.onclick = closePopups;
  back.oncontextmenu = (e) => {
    e.preventDefault();
    closePopups();
  };
  node.classList.add("popup");
  document.body.append(back, node);
  const r = node.getBoundingClientRect();
  node.style.left = `${Math.max(4, Math.min(x, innerWidth - r.width - 4))}px`;
  node.style.top = `${Math.max(4, Math.min(y, innerHeight - r.height - 4))}px`;
}

const canModerate = (m: ChatMessage) => signedIn(m.platform);

function messageMenu(v: SplitView, m: ChatMessage, x: number, y: number) {
  const menu = el("div", "menu");
  const item = (label: string, fn: () => void, danger = false) => {
    const b = el("button", danger ? "danger" : "", label);
    b.onclick = () => {
      closePopups();
      fn();
    };
    menu.append(b);
  };
  item("Reply", () => setReply(v, m));
  item(`Copy message`, () => navigator.clipboard.writeText(m.text));
  if (pinned?.id === m.id) item("Remove from stream", () => pin(null));
  else item("Show on stream", () => pin(m));
  item("Open user card", () => userCard(v, m));
  if (canModerate(m) && !m.deleted) item("Delete message", () => modAction(v, m, "delete"), true);
  popupAt(menu, x, y);
}

function pin(m: ChatMessage | null) {
  invoke("pin_message", { msg: m });
}


function duration(secs: number): string {
  const units: [number, string][] = [[604800, "w"], [86400, "d"], [3600, "h"], [60, "m"], [1, "s"]];
  for (const [n, u] of units) if (secs % n === 0) return `${secs / n}${u}`;
  return `${secs}s`;
}

const DONE: Record<string, string> = {
  delete: "Deleted a message from", ban: "Banned", unban: "Unbanned", mod: "Modded", unmod: "Unmodded", vip: "VIP'd", unvip: "Removed VIP from",
};

function modAction(v: SplitView, m: ChatMessage, action: string, seconds?: number) {
  invoke("mod_action", { channel: m.channel, action, userId: m.author.id, messageId: m.id, messageText: m.text, seconds: seconds ?? null })
    .then(() => {
      const what = action === "timeout" ? `Timed out ${m.author.display} for ${duration(seconds ?? 600)}` : `${DONE[action] ?? action} ${m.author.display}`;
      localNote(v, `${what} (${PLATFORMS[m.platform].label})`, false);
    })
    .catch((e) => localNote(v, String(e)));
}

/** Opens the person's card in its own window, or brings their open one to the front. */
async function userCard(_v: SplitView, m: ChatMessage) {
  closePopups();
  if (!m.author.id) return;
  const label = cardLabel(m.channel, m.author.id);
  const t: CardTarget = {
    origin, channel: m.channel, userId: m.author.id, login: m.author.login, display: m.author.display, platform: m.platform, msgId: m.id,
    color: renderMessage(m, opts()).querySelector<HTMLElement>(".name")?.style.color ?? "",
  };
  const url = `index.html#usercard/${encodeURIComponent(JSON.stringify(t))}`;
  const title = `${m.author.display} · ${m.channel.slice(m.channel.indexOf(":") + 1)}`;
  if (obs) return void invoke("open_window", { kind: "usercard", label, page: url, title });
  const existing = await WebviewWindow.getByLabel(label);
  if (existing) {
    await existing.unminimize();
    await existing.setFocus();
    return;
  }
  // Beside the chat window, on whichever side has room.
  const w = getCurrentWindow();
  const sf = await w.scaleFactor();
  const pos = (await w.outerPosition()).toLogical(sf);
  const size = (await w.outerSize()).toLogical(sf);
  const width = 380, height = Math.min(640, Math.max(420, size.height));
  let x = pos.x + size.width;
  const mon = await currentMonitor();
  if (mon && x + width > (mon.position.x + mon.size.width) / mon.scaleFactor) x = Math.max(mon.position.x / mon.scaleFactor, pos.x - width);
  new WebviewWindow(label, { url, title, width, height, x, y: pos.y, minWidth: 300, minHeight: 300, alwaysOnTop: S.general.alwaysOnTop });
}

/** A card window's Reply / Mention / Ignore, done in the chat that opened it. */
function cardAction(p: { origin: string; action: string; channel: string; msgId: string; login: string; display: string }) {
  if (p.origin !== origin) return;
  if (p.action === "ignore") {
    S.highlights.ignoredUsers = [S.highlights.ignoredUsers, p.login].filter(Boolean).join("\n");
    save();
    renderAll();
    return;
  }
  const v = focused?.keys.has(p.channel) ? focused : views.find((x) => x.keys.has(p.channel));
  if (!v) return;
  const m = byId.get(p.msgId);
  if (p.action === "reply" && m) setReply(v, m);
  else insertText(v, `@${p.display.replace(/^@/, "")} `);
  v.input.focus();
}

// ---------------------------------------------------------------- channel dialog (new tab / split / edit)

function channelDialog(o: { mode: "tab" | "split" | "edit"; split?: Split }) {
  closePopups();
  const back = el("div", "backdrop");
  const dlg = el("div", "popup dialog");
  const titles = { tab: "New tab", split: "Open a chat beside this one", edit: "Channels in this chat" };
  dlg.append(el("h2", "", titles[o.mode]));
  const chans: ChannelRef[] = o.split ? o.split.channels.map((c) => ({ ...c })) : [];

  let nameInput: HTMLInputElement | null = null;
  if (o.mode === "tab") {
    const l = el("label", "field");
    l.append(el("span", "", "Tab name"));
    nameInput = el("input");
    nameInput.placeholder = "My stream";
    l.append(nameInput);
    dlg.append(l);
  }
  const listEl = el("div", "chan-list");
  const modeBox = el("fieldset", "mode");
  const drawList = () => {
    listEl.replaceChildren();
    if (!chans.length) listEl.append(el("div", "muted", "Add at least one channel. Add your Twitch and your YouTube to read both in one feed."));
    chans.forEach((c, i) => {
      const row = el("div", "chan-row");
      const label = el("div", "chan-name");
      label.append(el("strong", "", channelLabel(c)));
      if (c.platform === "youtube" && !c.name.startsWith("v:")) label.append(el("span", "muted", "Joins each new live stream by itself"));
      const rm = el("button", "icon-btn", "×");
      rm.setAttribute("aria-label", "Remove channel");
      rm.onclick = () => {
        chans.splice(i, 1);
        drawList();
      };
      row.append(platformIcon(c.platform), label, rm);
      listEl.append(row);
    });
    modeBox.hidden = o.mode !== "tab" || chans.length < 2;
  };

  const addRow = el("div", "add-row");
  const sel = el("select");
  for (const p of ["twitch", "youtube"] as Platform[]) sel.append(Object.assign(el("option", "", PLATFORMS[p].label), { value: p }));
  const inp = el("input");
  inp.placeholder = "Channel name, @handle or URL";
  const addBtn = el("button", "", "Add");
  const err = el("div", "error-text");
  const add = () => {
    const c = parseChannel(sel.value as Platform, inp.value);
    if (!c) {
      err.textContent = "That doesn't look like a channel name.";
      return;
    }
    err.textContent = "";
    if (!chans.some((x) => channelKey(x) === channelKey(c))) chans.push(c);
    inp.value = "";
    drawList();
    inp.focus();
  };
  addBtn.onclick = add;
  inp.onkeydown = (e) => {
    if (e.key === "Enter") add();
  };
  addRow.append(sel, inp, addBtn);

  modeBox.append(el("legend", "", "Show as"));
  const radio = (val: string, label: string, sub: string, checked: boolean) => {
    const l = el("label", "radio");
    const r = el("input");
    r.type = "radio";
    r.name = "mode";
    r.value = val;
    r.checked = checked;
    const t = el("span");
    t.append(el("strong", "", label), el("br"), el("span", "muted", sub));
    l.append(r, t);
    modeBox.append(l);
  };
  radio("combined", "One combined feed", "All channels merged, each message marked with its platform", true);
  radio("splits", "Side by side", "One chat per channel; the window widens for each", false);

  const btns = el("div", "dialog-btns");
  const cancel = el("button", "", "Cancel");
  cancel.onclick = closePopups;
  const ok = el("button", "primary", o.mode === "edit" ? "Save" : o.mode === "tab" ? "Create tab" : "Open");
  ok.onclick = () => {
    if (inp.value.trim()) add();
    if (!chans.length) {
      err.textContent = "Add a channel first.";
      return;
    }
    if (o.mode === "edit" && o.split) {
      o.split.channels = chans;
    } else if (o.mode === "split") {
      const t = activeTab();
      if (t) t.splits.push({ id: uid(), channels: chans });
    } else {
      const combined = (modeBox.querySelector<HTMLInputElement>("input:checked")?.value ?? "combined") === "combined";
      const name = nameInput?.value.trim() || (combined && chans.length > 1 ? "Combined" : channelLabel(chans[0]));
      const tab: Tab = { id: uid(), name, splits: combined ? [{ id: uid(), channels: chans }] : chans.map((c) => ({ id: uid(), channels: [c] })) };
      S.tabs.push(tab);
      S.activeTab = tab.id;
      if (!S.overlays.length) S.overlays.push(defaultOverlay(tab.id));
    }
    closePopups();
    save();
    syncChannels();
    renderAll();
  };
  btns.append(cancel, ok);
  dlg.append(listEl, addRow, err, modeBox, btns);
  drawList();
  back.onclick = closePopups;
  document.body.append(back, dlg);
  (nameInput ?? inp).focus();
}

// ---------------------------------------------------------------- tabs, status bar, layout

let tabBar: HTMLElement, splitsEl: HTMLElement, statusBar: HTMLElement, titleBar: HTMLElement;
let maximized = false;

/** Our own title bar (the window has no Windows frame), so pin and settings sit beside minimise and maximise. */
function renderTitleBar() {
  titleBar.replaceChildren();
  const top = iconBtn("pin", S.general.alwaysOnTop ? "Always on top: on (click to turn off)" : "Keep Chat+ on top of other windows", () => {
    S.general.alwaysOnTop = !S.general.alwaysOnTop;
    applyOnTop();
    save();
    renderTitleBar();
  }, `tb-btn${S.general.alwaysOnTop ? " on" : ""}`);
  top.setAttribute("aria-pressed", String(S.general.alwaysOnTop));
  // Stream Manager: the Stream screen (title, category, viewers) is a window of its own.
  const stream = STREAM ? [iconBtn("stream", "Stream info: title, category, viewers", () => invoke("show_window", { kind: "stream" }), "tb-btn")] : [];
  const gear = iconBtn("gear", "Settings (Ctrl+,)", () => openSettings(), "tb-btn");
  // OBS's dock has its own frame: no pin/minimise/maximise/close.
  if (obs) titleBar.append(tbBrand("Chat+"), ...stream, gear);
  else titleBar.append(tbBrand("Chat+"), ...stream, top, gear, ...windowControls(maximized));
}


/** A tab name is being edited: re-rendering the tab bar would throw the text box away. */
let renaming = false;

function renderTabs() {
  if (dock || renaming) return;
  tabBar.replaceChildren();
  const active = activeTab();
  for (const t of S.tabs) {
    const b = el("button", `tab${t.id === active?.id ? " active" : ""}`);
    b.dataset.tab = t.id;
    const platforms = [...new Set(t.splits.flatMap((s) => s.channels.map((c) => c.platform)))];
    const icons = el("span", "tab-icons");
    for (const p of platforms) icons.append(platformIcon(p));
    b.append(icons, el("span", "tab-name", t.name));
    const live = t.splits.some((s) => s.channels.some((c) => statuses.get(channelKey(c))?.live));
    if (live) b.append(Object.assign(el("span", "live-dot"), { title: "Live" }));
    const n = unread.get(t.id);
    if (n && t.id !== active?.id) b.append(el("span", "unread", n > 99 ? "99+" : String(n)));
    b.onclick = () => switchTab(t.id);
    b.onauxclick = (e) => {
      if (e.button === 1) closeTab(t);
    };
    b.ondblclick = () => renameTab(t);
    b.oncontextmenu = (e) => {
      e.preventDefault();
      const menu = el("div", "menu");
      const r = el("button", "", "Rename");
      r.onclick = () => (closePopups(), renameTab(t));
      const c = el("button", "danger", "Close tab");
      c.onclick = () => (closePopups(), closeTab(t));
      menu.append(r, c);
      popupAt(menu, e.clientX, e.clientY);
    };
    tabBar.append(b);
  }
  const add = el("button", "tab add", "+");
  add.title = "New tab (Ctrl+T)";
  add.setAttribute("aria-label", "New tab");
  add.onclick = () => channelDialog({ mode: "tab" });
  tabBar.append(add);
  renderTitleBar();
}

/** The tab turns into a text box: Enter or clicking away saves, Esc cancels. (window.prompt
 * shows its box in the Linux AppImage but never hands the name back.) */
function renameTab(t: Tab) {
  // Looked up again because the first click of a double-click can redraw the tab bar.
  const b = tabBar.querySelector(`[data-tab="${CSS.escape(t.id)}"]`);
  if (!b) return;
  const input = el("input", "tab tab-rename");
  input.value = t.name;
  input.setAttribute("aria-label", "Tab name");
  let done = false;
  const finish = (keep: boolean) => {
    if (done) return;
    done = true;
    renaming = false;
    const name = input.value.trim();
    // Settings may have been reloaded since the box opened (a tab switch saves, and the saved
    // copy comes back as new objects), so find the tab again rather than renaming a stale one.
    const cur = S.tabs.find((x) => x.id === t.id);
    if (keep && cur && name && name !== cur.name) {
      cur.name = name;
      save();
    }
    renderTabs();
  };
  input.onkeydown = (e) => {
    e.stopPropagation();
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
  };
  input.onblur = () => finish(true);
  renaming = true;
  b.replaceWith(input);
  input.focus();
  input.select();
}

function closeTab(t: Tab) {
  S.tabs = S.tabs.filter((x) => x !== t);
  if (S.activeTab === t.id) S.activeTab = S.tabs[0]?.id ?? "";
  save();
  syncChannels();
  renderAll();
}

function switchTab(id: string) {
  if (S.activeTab === id) return;
  S.activeTab = id;
  unread.delete(id);
  save();
  renderAll();
}

function renderStatusBar() {
  if (dock) return;
  statusBar.replaceChildren();
  const joined = new Set<string>();
  for (const t of S.tabs) for (const sp of t.splits) for (const c of sp.channels) joined.add(channelKey(c));
  const byPlatform = new Map<Platform, Status[]>();
  for (const k of joined) {
    const p = k.split(":")[0] as Platform;
    const s = statuses.get(k);
    if (!byPlatform.has(p)) byPlatform.set(p, []);
    if (s) byPlatform.get(p)!.push(s);
  }
  for (const [p, list] of byPlatform) {
    const bad = list.find((s) => s.state === "error");
    const ok = list.some((s) => s.state === "connected");
    const s = el("span", "st");
    const dot = el("span", `dot ${bad ? "red" : ok ? "green" : "grey"}`);
    s.append(dot, PLATFORMS[p].label);
    s.title = bad?.detail ?? (ok ? "Connected" : list.find((x) => x.detail)?.detail ?? "Connecting…");
    statusBar.append(s);
  }
  statusBar.append(el("span", "grow"));
  if (pinned) {
    const p = el("button", "linkish", "Unpin");
    p.title = `${pinned.author.display}: ${pinned.text}`;
    p.onclick = () => pin(null);
    const s = el("span", "st");
    s.append("On stream · ", p);
    statusBar.append(s);
  }
  const o = el("span", "st");
  o.append(el("span", `dot ${overlayClients ? "green" : "grey"}`), `Overlay ${overlayClients}`);
  o.title = overlayClients ? `${overlayClients} OBS source(s) connected` : "No OBS sources connected";
  statusBar.append(o);
}

function applyOnTop() {
  getCurrentWindow().setAlwaysOnTop(S.general.alwaysOnTop).catch(console.error);
}

function renderAll() {
  if (!dock && !obs) applyOnTop();
  document.documentElement.style.setProperty("--fs", `${S.general.fontSize}px`);
  renderTabs();
  splitsEl.replaceChildren();
  views = [];
  const t = activeTab();
  if (!t) {
    const empty = el("div", "empty");
    empty.append(el("h2", "", "Welcome to Chat+"), el("p", "muted", "Add your Twitch and YouTube channels to read both chats in one feed."));
    const b = el("button", "primary", "Add your stream");
    b.onclick = () => channelDialog({ mode: "tab" });
    empty.append(b);
    splitsEl.append(empty);
  } else {
    for (const sp of t.splits) {
      const v = makeView(sp);
      views.push(v);
      splitsEl.append(v.root);
    }
    for (const v of views) toBottom(v);
    focused = views[0] ?? null;
  }
  placeChatters();
  renderStatusBar();
  fitWindow();
}

const chattersMode = () => (!dock && S.general.chattersBeside ? "beside" : "replace");

/** Puts the open chatter list beside the chats, or in place of its own chat. */
function placeChatters() {
  if (!chPanel) return;
  const v = views.find((x) => x.split.id === chPanel!.splitId);
  if (!v) return closeChatters();
  chPanel.panel.setMode(chattersMode());
  if (chattersMode() === "replace") {
    v.root.hidden = true;
    v.root.after(chPanel.panel.root);
  } else {
    splitsEl.append(chPanel.panel.root);
  }
}

function closeChatters() {
  if (!chPanel) return;
  const v = views.find((x) => x.split.id === chPanel!.splitId);
  chPanel.panel.destroy();
  chPanel = null;
  if (v) {
    v.root.hidden = false;
    toBottom(v);
    v.input.focus();
  }
  for (const x of views) renderHeader(x);
  fitWindow();
}

let lastFit = "";
/** Widens or narrows the window for its splits (and a chatter list beside them). In OBS the
 *  plugin does the resizing, so tell it what's showing. */
async function fitWindow() {
  if (dock) return;
  const n = Math.max(1, activeTab()?.splits.length ?? 1);
  const extra = chPanel && chattersMode() === "beside" ? CHATTERS_WIDTH + 1 : 0;
  if (obs) return void invoke("obs_layout", { splits: n, extra });
  const w = getCurrentWindow();
  try {
    if (await w.isMaximized()) return;
    const fit = `${n}/${extra}/${S.general.chatWidth}`;
    if (fit === lastFit) return;
    lastFit = fit;
    const width = n * S.general.chatWidth + (n - 1) + extra;
    const sf = await w.scaleFactor();
    const size = (await w.innerSize()).toLogical(sf);
    if (Math.abs(size.width - width) < 2) return;
    await w.setSize(new LogicalSize(width, size.height));
    const mon = await currentMonitor();
    if (!mon) return;
    const pos = (await w.outerPosition()).toLogical(sf);
    const outer = (await w.outerSize()).toLogical(sf);
    const left = mon.position.x / mon.scaleFactor;
    const right = left + mon.size.width / mon.scaleFactor;
    if (pos.x + outer.width > right) await w.setPosition(new LogicalPosition(Math.max(left, right - outer.width), pos.y));
  } catch (e) {
    console.error(e);
  }
}

/** Opens the chatter list for this chat, or closes it if it's already showing this chat's. */
function openChatters(v: SplitView) {
  const keys = [...v.keys];
  const title = splitTitle(v.split);
  if (chPanel?.splitId === v.split.id) return closeChatters();
  if (chPanel) {
    const old = views.find((x) => x.split.id === chPanel!.splitId);
    if (old) old.root.hidden = false;
    chPanel.splitId = v.split.id;
    chPanel.panel.show(keys, title);
  } else {
    chPanel = {
      splitId: v.split.id,
      panel: chattersPanel(keys, title, chattersMode(), {
        seen: seenChatters,
        mention: (k, name) => {
          const target = views.find((x) => k.some((key) => x.keys.has(key)));
          if (target) insertText(target, `@${name} `);
        },
        toggleMode: () => {
          if (dock) return;
          S.general.chattersBeside = !S.general.chattersBeside;
          save();
          const pv = views.find((x) => x.split.id === chPanel?.splitId);
          if (pv) pv.root.hidden = false;
          placeChatters();
          fitWindow();
        },
        close: closeChatters,
      }),
    };
  }
  placeChatters();
  for (const x of views) renderHeader(x);
  fitWindow();
}

/** Everyone seen chatting in these channels, with their roles, for the chatter list. */
function seenChatters(keys: string[]) {
  const out: Record<string, Person[]> = {};
  for (const k of keys) {
    const people = new Map<string, Person>();
    for (const m of buffers.get(k) ?? []) {
      const a = m.author;
      if (!a.display || m.kind === "system") continue;
      people.set(a.login.toLowerCase(), {
        login: a.login, display: a.display, color: a.color, platform: m.platform,
        broadcaster: a.isBroadcaster, mod: a.isMod, vip: a.badges.some((b) => b.id === "vip"),
      });
    }
    out[k] = [...people.values()];
  }
  return out;
}

export async function openSettings(page?: string) {
  if (obs) return void invoke("open_window", { kind: "settings", page });
  const existing = await WebviewWindow.getByLabel("settings");
  if (existing) {
    await existing.setFocus();
    if (page) emit("settings-page", page);
    return;
  }
  new WebviewWindow("settings", {
    url: `index.html#settings${page ? "/" + page : ""}`,
    title: STREAM ? "Stream Manager Settings" : "Chat+ Settings",
    width: 980,
    height: 780,
    minWidth: 640,
    minHeight: 480,
    // Like user cards: with the pin on, Settings would otherwise open behind the chat.
    alwaysOnTop: S.general.alwaysOnTop,
  });
}

/** Ctrl+W: the focused chat if there are several, otherwise the tab. */
function closeCurrent() {
  const t = activeTab();
  if (!t) return;
  if (t.splits.length > 1 && focused) closeSplit(focused.split);
  else closeTab(t);
}

function onKey(e: KeyboardEvent) {
  if (!e.ctrlKey) {
    if (e.key === "Escape") closePopups();
    return;
  }
  const k = e.key.toLowerCase();
  if (dock && k !== "f") return;
  if (k === "t") {
    e.preventDefault();
    channelDialog({ mode: "tab" });
  } else if (k === "w") {
    e.preventDefault();
    closeCurrent();
  } else if (k === "f") {
    e.preventDefault();
    if (focused) toggleSearch(focused, true);
  } else if (e.key === "Tab" && S.tabs.length > 1) {
    e.preventDefault();
    const i = S.tabs.findIndex((t) => t.id === activeTab()?.id);
    const n = S.tabs.length;
    switchTab(S.tabs[(i + (e.shiftKey ? -1 : 1) + n) % n].id);
  } else if (k === ",") {
    e.preventDefault();
    openSettings();
  }
}

/** `dockKey` ("twitch:name", "youtube:@handle", "youtube:v:<video id>") opens a docked chat. */
export async function startApp(dockKey?: string) {
  if (dockKey) {
    const i = dockKey.indexOf(":");
    dock = { platform: dockKey.slice(0, i) as Platform, name: dockKey.slice(i + 1) };
    document.body.classList.add("docked");
  }
  S = withDefaults(await invoke("get_settings"));
  applyDock();
  accounts = await invoke("get_accounts");
  const info = await invoke<{ clients: number; pinned: ChatMessage | null }>("overlay_info");
  overlayClients = info.clients;
  pinned = info.pinned;

  titleBar = el("header", "titlebar");
  titleBar.setAttribute("data-tauri-drag-region", "");
  tabBar = el("nav", "tabs");
  splitsEl = el("main", "splits");
  statusBar = el("footer", "status");
  if (dock) app.append(splitsEl);
  else if (obs) app.append(titleBar, tabBar, splitsEl, statusBar);
  else {
    app.append(titleBar, updateBar, tabBar, splitsEl, statusBar);
    watchForUpdates();
    const win = getCurrentWindow();
    maximized = await win.isMaximized();
    await win.onResized(async () => {
      const m = await win.isMaximized();
      if (m !== maximized) {
        maximized = m;
        renderTitleBar();
      }
    });
  }
  renderAll();
  syncChannels();

  await listen<ChatEvent>("chat", (e) => onEvent(e.payload));
  await listen<Settings>("settings-changed", (e) => {
    const next = withDefaults(e.payload);
    if (dock) {
      // Keep showing the docked channel; remember the user's real tabs from the new settings.
      const prev = S;
      S = next;
      applyDock();
      S = prev;
    }
    const pick = (s: Settings) => JSON.stringify([s.tabs, s.activeTab, s.general, s.highlights]);
    const changed = pick(next) !== pick(S);
    S = next;
    if (changed) {
      syncChannels();
      renderAll();
    }
  });
  await listen("accounts-changed", async () => {
    accounts = await invoke("get_accounts");
    for (const v of views) {
      if (S.general.sendToAllByDefault) v.targets = new Set(v.keys);
      renderChips(v);
    }
  });
  await listen<number>("overlay-clients", (e) => {
    overlayClients = e.payload;
    renderStatusBar();
  });
  await listen<ChatMessage | null>("pinned", (e) => {
    pinned = e.payload;
    renderStatusBar();
  });
  await listen<{ origin: string; to: string; channel: string; userId: string }>("usercard-request", (e) => {
    const p = e.payload;
    if (p.origin !== origin) return;
    const messages = (buffers.get(p.channel) ?? []).filter((m) => m.author.id === p.userId && m.kind !== "system");
    emit("usercard-data", { to: p.to, messages });
  });
  await listen<Parameters<typeof cardAction>[0]>("usercard-action", (e) => cardAction(e.payload));
  document.addEventListener("keydown", onKey);
  // On Windows Ctrl+W is caught before WebView2 can keep it (see forward_ctrl_w in lib.rs).
  if (!dock) await listen("ctrl-w", closeCurrent);
}
