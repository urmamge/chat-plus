// A user card in its own window, opened by clicking a name. The chat that opened it (the main
// window or the OBS dock) sends over what it has of that person's messages, and new ones come in
// live. Reply, Mention and Ignore are done by that chat; moderation and the stream pin happen here.

import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { el, platformIcon, renderMessage, RenderOpts } from "./render";
import { ChatEvent, ChatMessage, Platform, PLATFORMS, withDefaults } from "./types";

/** What the chat puts in the card window's URL. */
export interface CardTarget {
  origin: string;
  channel: string;
  userId: string;
  login: string;
  display: string;
  color: string;
  platform: Platform;
  /** The message that was clicked: the one Delete and Show on stream act on. */
  msgId: string;
}

/** A window label for this person in this channel, so clicking them again finds the open card. */
export function cardLabel(channel: string, userId: string): string {
  let h = 0;
  for (const c of `${channel}|${userId}`) h = (Math.imul(h, 31) + c.charCodeAt(0)) | 0;
  return `card-${(h >>> 0).toString(36)}`;
}

const TIMEOUTS: [string, number][] = [
  ["1m", 60], ["5m", 300], ["10m", 600], ["30m", 1800], ["1h", 3600], ["3h", 10800], ["1d", 86400], ["3d", 259200], ["1w", 604800],
];

const DONE: Record<string, string> = {
  delete: "Deleted a message from", ban: "Banned", unban: "Unbanned", mod: "Modded", unmod: "Unmodded", vip: "VIP'd", unvip: "Removed VIP from",
};

function duration(secs: number): string {
  const units: [number, string][] = [[604800, "w"], [86400, "d"], [3600, "h"], [60, "m"], [1, "s"]];
  for (const [n, u] of units) if (secs % n === 0) return `${secs / n}${u}`;
  return `${secs}s`;
}

export async function startUserCard(arg: string) {
  document.body.classList.add("card-window");
  let t: CardTarget;
  try {
    t = JSON.parse(decodeURIComponent(arg));
  } catch {
    return;
  }
  const S = withDefaults(await invoke("get_settings"));
  let accounts = await invoke<{ twitch: string | null; youtube: string | null }>("get_accounts");
  let pinned = (await invoke<{ pinned: ChatMessage | null }>("overlay_info")).pinned;
  const opts: RenderOpts = { timestamps: S.general.timestamps, icons: false, badges: true, thirdPartyEmotes: S.general.thirdPartyEmotes, nameMode: "user" };
  const msgs = new Map<string, ChatMessage>();
  const clicked = () => msgs.get(t.msgId) ?? [...msgs.values()].pop() ?? null;
  const signedIn = () => (t.platform === "twitch" ? !!accounts.twitch : !!accounts.youtube);

  const root = document.getElementById("app")!;
  const card = el("div", "card-page");
  root.append(card);

  const head = el("div", "card-head");
  const avatar = el("div", "avatar");
  const info = el("div", "card-info");
  const nameRow = el("div", "card-name");
  const nm = el("strong", "", t.display);
  nm.style.color = t.color;
  nameRow.append(platformIcon(t.platform), nm);
  const meta = el("div", "muted", t.platform === "youtube" ? "YouTube channel" : "");
  const chan = el("div", "muted card-channel", `in ${t.channel.slice(t.channel.indexOf(":") + 1)}`);
  info.append(nameRow, meta, chan);
  head.append(avatar, info);

  if (t.platform === "twitch") {
    invoke<{ createdAt?: string; avatar?: string }>("user_info", { channel: t.channel, userId: t.userId })
      .then((u) => {
        if (u.avatar) avatar.style.backgroundImage = `url(${u.avatar})`;
        if (u.createdAt) meta.textContent = `Account created ${new Date(u.createdAt).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" })}`;
      })
      .catch(() => {});
  }

  const note = el("div", "card-note muted");
  const say = (text: string, error = false) => {
    note.textContent = text;
    note.classList.toggle("err", error);
  };

  const modAction = (action: string, seconds?: number, m = clicked()) => {
    invoke("mod_action", { channel: t.channel, action, userId: t.userId, messageId: m?.id ?? null, messageText: m?.text ?? null, seconds: seconds ?? null })
      .then(() => say(action === "timeout" ? `Timed out ${t.display} for ${duration(seconds ?? 600)}` : `${DONE[action] ?? action} ${t.display} (${PLATFORMS[t.platform].label})`))
      .catch((e) => say(String(e), true));
  };

  const mod = el("div", "card-mod");
  let delBtn: HTMLButtonElement | null = null;
  function renderMod() {
    mod.replaceChildren();
    delBtn = null;
    if (!signedIn()) return;
    // Three groups, no titles: delete / timeouts and bans / mod and VIP.
    const group = (cls: string) => {
      const g = el("div", `mod-group ${cls}`);
      mod.append(g);
      return (label: string, fn: () => void, extra = "") => {
        const x = el("button", extra, label);
        x.onclick = fn;
        g.append(x);
        return x;
      };
    };
    delBtn = group("mod-delete")("Delete message", () => modAction("delete"));
    delBtn.disabled = !!clicked()?.deleted;

    const time = group("mod-time");
    for (const [l, s] of TIMEOUTS) time(l, () => modAction("timeout", s));
    const custom = el("div", "mod-custom");
    const amount = el("input");
    amount.type = "number";
    amount.min = "1";
    amount.value = "15";
    amount.setAttribute("aria-label", "Custom timeout length");
    const unit = el("select");
    unit.setAttribute("aria-label", "Custom timeout unit");
    for (const [label, secs] of [["seconds", 1], ["minutes", 60], ["hours", 3600], ["days", 86400]] as const) {
      unit.append(Object.assign(el("option", "", label), { value: String(secs) }));
    }
    unit.value = "60";
    const go = el("button", "", "Time out");
    go.onclick = () => {
      const secs = Math.round(Number(amount.value) * Number(unit.value));
      if (secs > 0) modAction("timeout", secs);
    };
    amount.onkeydown = (e) => {
      if (e.key === "Enter") go.click();
    };
    custom.append(amount, unit, go);
    const bans = el("div", "mod-bans");
    const ban = el("button", "danger", "Ban");
    ban.onclick = () => modAction("ban");
    const unban = el("button", "", "Unban");
    unban.onclick = () => modAction("unban");
    bans.append(ban, unban);
    mod.querySelector(".mod-time")!.append(custom, bans);

    const roles = group("mod-roles");
    roles("Mod", () => modAction("mod"));
    roles("Unmod", () => modAction("unmod"));
    if (t.platform === "twitch") {
      roles("VIP", () => modAction("vip"));
      roles("Unvip", () => modAction("unvip"));
    }
  }

  const actions = el("div", "card-actions");
  const toChat = (action: string) => emit("usercard-action", { origin: t.origin, action, channel: t.channel, msgId: clicked()?.id ?? t.msgId, login: t.login, display: t.display });
  function renderActions() {
    actions.replaceChildren();
    const a = (label: string, fn: () => void, cls = "") => {
      const x = el("button", cls, label);
      x.onclick = fn;
      actions.append(x);
    };
    a("Reply", () => toChat("reply"));
    a("Mention", () => toChat("mention"));
    a("Ignore", () => {
      toChat("ignore");
      say(`Ignoring ${t.display}. Undo in Settings → Highlights.`);
    });
    const m = clicked();
    const on = !!m && pinned?.id === m.id;
    a(on ? "Remove from stream" : "Show on stream", () => invoke("pin_message", { msg: on ? null : m }), "accent");
  }

  const section = el("div", "muted section", "Messages");
  const recent = el("div", "recent");
  function renderRecent() {
    const atBottom = recent.scrollHeight - recent.scrollTop - recent.clientHeight < 40;
    recent.replaceChildren();
    const list = [...msgs.values()].sort((a, b) => a.ts - b.ts);
    if (!list.length) recent.append(el("p", "muted card-empty", "No messages from them since Chat+ opened."));
    for (const m of list) {
      const row = renderMessage(m, opts);
      if (m.id === t.msgId) row.classList.add("clicked");
      recent.append(row);
    }
    section.textContent = `Messages (${list.length})`;
    if (atBottom) recent.scrollTop = recent.scrollHeight;
  }

  card.append(head, mod, actions, section, recent, note);
  renderMod();
  renderActions();
  renderRecent();
  recent.scrollTop = recent.scrollHeight;
  new ResizeObserver(() => (recent.scrollTop = recent.scrollHeight)).observe(recent);

  const add = (list: ChatMessage[]) => {
    for (const m of list) if (m.author.id === t.userId && m.channel === t.channel && m.kind !== "system") msgs.set(m.id, m);
    renderRecent();
    renderActions();
    if (delBtn) delBtn.disabled = !!clicked()?.deleted;
  };
  await listen<{ to: string; messages: ChatMessage[] }>("usercard-data", (e) => {
    if (e.payload.to === getCurrentWebviewWindow().label) add(e.payload.messages);
  });
  await listen<ChatEvent>("chat", (e) => {
    const ev = e.payload;
    if (ev.type === "message") {
      if (ev.msg.author.id === t.userId && ev.msg.channel === t.channel) add([ev.msg]);
      return;
    }
    if (!("channel" in ev) || ev.channel !== t.channel) return;
    let changed = false;
    for (const m of msgs.values()) {
      if ((ev.type === "delete" && m.id === ev.id) || (ev.type === "clearUser" && ev.userId === t.userId)) {
        m.deleted = true;
        changed = true;
      }
    }
    if (changed) add([]);
  });
  await listen<ChatMessage | null>("pinned", (e) => {
    pinned = e.payload;
    renderActions();
  });
  await listen("accounts-changed", async () => {
    accounts = await invoke("get_accounts");
    renderMod();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") getCurrentWebviewWindow().close();
  });
  emit("usercard-request", { origin: t.origin, to: getCurrentWebviewWindow().label, channel: t.channel, userId: t.userId });
}
