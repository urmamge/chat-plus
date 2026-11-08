// The chatter list window, opened from a chat's header. It docks beside the main window.

import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { el, platformIcon } from "./render";
import { ChatEvent, Platform, readableColor } from "./types";

/** Someone who has chatted, with what their badges say about them. */
export interface Person {
  login: string;
  display: string;
  color: string | null;
  platform: Platform;
  broadcaster: boolean;
  mod: boolean;
  vip: boolean;
}

type ApiList = { total: number; users: { login: string; display: string }[] } | { error: string };

let keys: string[] = [];
const api = new Map<string, ApiList>();
const seen = new Map<string, Map<string, Person>>();
let filter = "";
let listEl: HTMLElement, countEl: HTMLElement;

const label = (key: string) => key.slice(key.indexOf(":") + 1);

function addSeen(key: string, p: Person) {
  let m = seen.get(key);
  if (!m) seen.set(key, (m = new Map()));
  m.set(p.login.toLowerCase(), p);
}

async function load() {
  emit("chatters-request", keys);
  await Promise.all(
    keys.filter((k) => k.startsWith("twitch:")).map(async (k) => {
      try {
        api.set(k, await invoke<ApiList>("chatters", { channel: k }));
      } catch (e) {
        api.set(k, { error: String(e) });
      }
    }),
  );
  render();
}

function friendly(err: string) {
  if (/moderator/i.test(err)) return "Twitch only shares the full list with the channel's moderators, so this shows people who've chatted since Chat+ opened.";
  return `${err}. Showing people who've chatted since Chat+ opened.`;
}

function render() {
  listEl.replaceChildren();
  let total = 0;
  for (const key of keys) {
    const platform = key.split(":")[0] as Platform;
    const known = seen.get(key) ?? new Map<string, Person>();
    const list = api.get(key);
    let people: Person[];
    if (list && "users" in list) {
      people = list.users.map((u) => known.get(u.login.toLowerCase()) ?? { login: u.login, display: u.display, color: null, platform, broadcaster: false, mod: false, vip: false });
      total += list.total;
    } else {
      people = [...known.values()];
      total += people.length;
    }
    if (keys.length > 1) {
      const head = el("div", "ch-channel");
      head.append(platformIcon(platform), label(key));
      listEl.append(head);
    }
    if (platform === "youtube") listEl.append(el("p", "muted ch-note", "YouTube doesn't share who's watching, so this shows people who've chatted since Chat+ opened."));
    else if (list && "error" in list) listEl.append(el("p", "muted ch-note", friendly(list.error)));

    const match = people.filter((p) => !filter || p.display.toLowerCase().includes(filter) || p.login.toLowerCase().includes(filter));
    const groups: [string, Person[]][] = [
      ["Broadcaster", match.filter((p) => p.broadcaster)],
      ["Moderators", match.filter((p) => p.mod && !p.broadcaster)],
      ["VIPs", match.filter((p) => p.vip && !p.mod && !p.broadcaster)],
      ["Chatters", match.filter((p) => !p.mod && !p.vip && !p.broadcaster)],
    ];
    for (const [title, group] of groups) {
      if (!group.length) continue;
      listEl.append(el("div", "ch-group", `${title} (${group.length})`));
      group.sort((a, b) => a.display.localeCompare(b.display));
      const frag = document.createDocumentFragment();
      for (const p of group.slice(0, 2000)) {
        const b = el("button", "ch-name", p.display);
        b.style.color = readableColor(p.color, p.login);
        b.title = `Mention ${p.display}`;
        b.onclick = () => emit("chatter-mention", { keys, name: p.display.replace(/^@/, "") });
        frag.append(b);
      }
      listEl.append(frag);
    }
  }
  countEl.textContent = `${total.toLocaleString()} ${total === 1 ? "chatter" : "chatters"}`;
}

export async function startChatters(arg: string) {
  document.body.classList.add("chatters-window");
  try {
    keys = JSON.parse(decodeURIComponent(arg));
  } catch {
    keys = [];
  }
  const root = document.getElementById("app")!;
  const head = el("div", "ch-head");
  countEl = el("strong", "", "…");
  const refresh = el("button", "", "Refresh");
  refresh.onclick = () => load();
  head.append(countEl, el("span", "grow"), refresh);
  const search = el("input", "ch-search");
  search.placeholder = "Search chatters…";
  search.setAttribute("aria-label", "Search chatters");
  search.oninput = () => {
    filter = search.value.trim().toLowerCase();
    render();
  };
  listEl = el("div", "ch-list");
  root.append(head, search, listEl);

  await listen<Record<string, Person[]>>("chatters-seen", (e) => {
    for (const [k, people] of Object.entries(e.payload)) if (keys.includes(k)) for (const p of people) addSeen(k, p);
    render();
  });
  await listen<ChatEvent>("chat", (e) => {
    const ev = e.payload;
    if (ev.type !== "message" || !keys.includes(ev.msg.channel) || !ev.msg.author.display) return;
    const a = ev.msg.author;
    const had = seen.get(ev.msg.channel)?.has(a.login.toLowerCase());
    addSeen(ev.msg.channel, {
      login: a.login, display: a.display, color: a.color, platform: ev.msg.platform,
      broadcaster: a.isBroadcaster, mod: a.isMod, vip: a.badges.some((b) => b.id === "vip"),
    });
    if (!had) render();
  });
  // Opened again from another chat: switch to that chat's channels.
  await listen<{ keys: string[]; title: string }>("chatters-show", (e) => {
    keys = e.payload.keys;
    api.clear();
    seen.clear();
    getCurrentWebviewWindow().setTitle(e.payload.title);
    countEl.textContent = "…";
    load();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") getCurrentWebviewWindow().close();
  });
  load();
  setInterval(load, 30_000);
}
