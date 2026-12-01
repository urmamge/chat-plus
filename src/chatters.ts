// The chatter list, opened from a chat's header. It's a panel in the chat window: in place of the
// chat it came from, or beside the chats (the window widens for it, like another split).

import { invoke } from "@tauri-apps/api/core";
import { el, platformIcon } from "./render";
import { iconBtn } from "./titlebar";
import { ChatMessage, Platform, readableColor } from "./types";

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

export interface ChattersPanel {
  root: HTMLElement;
  keys: string[];
  show(keys: string[], title: string): void;
  setMode(mode: "beside" | "replace"): void;
  onMessage(m: ChatMessage): void;
  destroy(): void;
}

export interface PanelHooks {
  /** Everyone seen chatting in these channels so far. */
  seen(keys: string[]): Record<string, Person[]>;
  mention(keys: string[], name: string): void;
  toggleMode(): void;
  close(): void;
}

const label = (key: string) => key.slice(key.indexOf(":") + 1);

function friendly(err: string) {
  if (/moderator/i.test(err)) return "Twitch only shares the full list with the channel's moderators, so this shows people who've chatted since Chat+ opened.";
  return `${err}. Showing people who've chatted since Chat+ opened.`;
}

export function chattersPanel(keys: string[], title: string, mode: "beside" | "replace", hooks: PanelHooks): ChattersPanel {
  const api = new Map<string, ApiList>();
  const seen = new Map<string, Map<string, Person>>();
  let filter = "";

  const root = el("section", "chatters-panel");
  const head = el("div", "split-head ch-head");
  const titleEl = el("strong", "ch-title", title);
  const countEl = el("span", "muted ch-count", "…");
  const modeBtn = iconBtn("columns", "", () => hooks.toggleMode());
  head.append(titleEl, countEl, el("span", "grow"), iconBtn("refresh", "Refresh", () => load()), modeBtn, iconBtn("close", "Close the chatter list (Esc)", () => hooks.close()));
  const search = el("input", "ch-search");
  search.placeholder = "Search chatters…";
  search.setAttribute("aria-label", "Search chatters");
  search.oninput = () => {
    filter = search.value.trim().toLowerCase();
    render();
  };
  search.onkeydown = (e) => {
    if (e.key === "Escape") hooks.close();
  };
  const listEl = el("div", "ch-list");
  root.append(head, search, listEl);

  function addSeen(key: string, p: Person) {
    let m = seen.get(key);
    if (!m) seen.set(key, (m = new Map()));
    m.set(p.login.toLowerCase(), p);
  }

  async function load() {
    for (const [k, people] of Object.entries(hooks.seen(keys))) for (const p of people) addSeen(k, p);
    render();
    const want = keys;
    await Promise.all(
      want.filter((k) => k.startsWith("twitch:")).map(async (k) => {
        try {
          api.set(k, await invoke<ApiList>("chatters", { channel: k }));
        } catch (e) {
          api.set(k, { error: String(e) });
        }
      }),
    );
    if (want === keys) render();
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
        const h = el("div", "ch-channel");
        h.append(platformIcon(platform), label(key));
        listEl.append(h);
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
      for (const [name, group] of groups) {
        if (!group.length) continue;
        listEl.append(el("div", "ch-group", `${name} (${group.length})`));
        group.sort((a, b) => a.display.localeCompare(b.display));
        const frag = document.createDocumentFragment();
        for (const p of group.slice(0, 2000)) {
          const b = el("button", "ch-name", p.display);
          b.style.color = readableColor(p.color, p.login);
          b.title = `Mention ${p.display}`;
          b.onclick = () => hooks.mention(keys, p.display.replace(/^@/, ""));
          frag.append(b);
        }
        listEl.append(frag);
      }
    }
    countEl.textContent = total.toLocaleString();
    countEl.title = `${total.toLocaleString()} ${total === 1 ? "chatter" : "chatters"}`;
  }

  function setMode(m: "beside" | "replace") {
    root.classList.toggle("replace", m === "replace");
    const tip = m === "beside" ? "Show in place of the chat" : "Show beside the chat";
    modeBtn.title = tip;
    modeBtn.setAttribute("aria-label", tip);
    modeBtn.classList.toggle("on", m === "beside");
  }
  setMode(mode);

  const timer = window.setInterval(load, 30_000);
  load();

  const panel: ChattersPanel = {
    root,
    keys,
    show(k, t) {
      keys = panel.keys = k;
      titleEl.textContent = t;
      api.clear();
      seen.clear();
      countEl.textContent = "…";
      load();
    },
    setMode,
    onMessage(m) {
      if (m.kind === "system" || !keys.includes(m.channel) || !m.author.display) return;
      const a = m.author;
      const had = seen.get(m.channel)?.has(a.login.toLowerCase());
      addSeen(m.channel, {
        login: a.login, display: a.display, color: a.color, platform: m.platform,
        broadcaster: a.isBroadcaster, mod: a.isMod, vip: a.badges.some((b) => b.id === "vip"),
      });
      if (!had) render();
    },
    destroy() {
      clearInterval(timer);
      root.remove();
    },
  };
  return panel;
}
