// Draws one chat message. Used by both the app and the OBS overlay so they always look alike.

import { ChatMessage, Platform, PLATFORMS, readableColor } from "./types";

export interface RenderOpts {
  timestamps: boolean;
  icons: boolean;
  badges: boolean;
  thirdPartyEmotes: boolean;
  nameMode: "user" | "platform" | "fixed";
  fixedName?: string;
  customIcons?: Partial<Record<Platform, string>>;
  layout?: "inline" | "stacked";
}

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** The platforms' own logos: Twitch's Glitch and YouTube's play button. */
const LOGOS: Partial<Record<Platform, string>> = {
  twitch:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#fff" d="M6.86 1.71h13.71v9.43l-3.43 3.43h-3.43l-3 3v-3H6.86z"/>' +
    '<path fill="#9146ff" d="M11.57 4.71h1.72v5.15h-1.72zm4.72 0H18v5.15h-1.71zM6 0 1.71 4.29v15.42h5.15V24l4.28-4.29h3.43L22.29 12V0zm14.57 11.14-3.43 3.43h-3.43l-3 3v-3H6.86V1.71h13.71z"/></svg>',
  youtube:
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#ff0000" d="M23.5 6.19a3.02 3.02 0 0 0-2.12-2.14C19.5 3.55 12 3.55 12 3.55s-7.5 0-9.38.5A3.02 3.02 0 0 0 .5 6.19C0 8.07 0 12 0 12s0 3.93.5 5.81a3.02 3.02 0 0 0 2.12 2.14c1.88.5 9.38.5 9.38.5s7.5 0 9.38-.5a3.02 3.02 0 0 0 2.12-2.14C24 15.93 24 12 24 12s0-3.93-.5-5.81z"/>' +
    '<path fill="#fff" d="M9.55 15.57V8.43L15.82 12z"/></svg>',
};

export function platformIcon(p: Platform, custom?: string): HTMLElement {
  if (custom) {
    const img = el("img", "pi");
    img.src = custom;
    img.alt = PLATFORMS[p].label;
    return img;
  }
  const s = el("span", `pi pi-${p}`);
  s.title = PLATFORMS[p].label;
  if (LOGOS[p]) s.innerHTML = LOGOS[p];
  else s.textContent = PLATFORMS[p].letter;
  return s;
}

const BADGE_TEXT: Record<string, string> = {
  broadcaster: "HOST", owner: "OWNER", moderator: "MOD", subscriber: "SUB", vip: "VIP",
  member: "MEMBER", verified: "✓", staff: "STAFF", partner: "✓", founder: "SUB",
};

function badge(b: { id: string; title: string; url: string | null }): HTMLElement | null {
  if (b.url) {
    const img = el("img", "badge");
    img.src = b.url;
    img.alt = b.title;
    img.title = b.title;
    return img;
  }
  const t = BADGE_TEXT[b.id];
  if (!t) return null;
  const s = el("span", `badge-t b-${b.id}`, t);
  s.title = b.title;
  return s;
}

export function nameColor(m: ChatMessage, o: RenderOpts): string {
  if (o.nameMode === "platform") return PLATFORMS[m.platform].color === "#53fc18" ? "#53fc18" : readableColor(PLATFORMS[m.platform].color, "");
  if (o.nameMode === "fixed") return o.fixedName || "#ffffff";
  if (m.platform === "youtube" && m.author.isBroadcaster) return "#ffd600";
  if (m.platform === "youtube" && m.author.isMod) return "#5e84f1";
  return readableColor(m.author.color, m.author.login || m.author.display);
}

export function renderMessage(m: ChatMessage, o: RenderOpts): HTMLElement {
  const root = el("div", `msg kind-${m.kind}`);
  root.dataset.id = m.id;
  root.dataset.channel = m.channel;
  root.dataset.user = m.author.id;
  root.dataset.ts = String(m.ts);
  if (m.action) root.classList.add("action");
  if (m.firstMsg) root.classList.add("first");
  if (m.deleted) root.classList.add("deleted");
  if (m.highlight) root.classList.add("highlight");
  if (m.error) root.classList.add("error");

  if (m.eventText) root.append(el("div", "event-head", m.eventText));
  if (m.replyTo) {
    const r = el("div", "reply");
    r.append(el("span", "reply-arrow", "↳ "), el("span", "reply-name", `@${m.replyTo.author}`), document.createTextNode(`: ${m.replyTo.text}`));
    root.append(r);
  }
  if (m.kind === "system" && !m.author.display) {
    const line = el("div", "line");
    if (o.timestamps) line.append(el("span", "ts", time(m.ts)));
    line.append(el("span", "sys", m.text));
    root.append(line);
    return root;
  }
  // Events with no message of their own (gifted subs, raids) only show the headline.
  const hasBody = m.fragments.length > 0;
  if (!hasBody && m.eventText) return root;

  const line = el("div", o.layout === "stacked" ? "line stacked" : "line");
  const head = el("span", "head");
  if (o.timestamps) head.append(el("span", "ts", time(m.ts)));
  if (o.icons) head.append(platformIcon(m.platform, o.customIcons?.[m.platform]));
  if (o.badges) for (const b of m.author.badges) {
    const e = badge(b);
    if (e) head.append(e);
  }
  const name = el("span", "name", m.author.display);
  name.style.color = nameColor(m, o);
  head.append(name);
  if (!m.action && o.layout !== "stacked") head.append(el("span", "colon", ":"));
  line.append(head);

  const body = el("span", "body");
  if (m.action) body.style.color = name.style.color;
  for (const f of m.fragments) {
    if (f.type === "text") body.append(document.createTextNode(f.text));
    else if (f.type === "emote") {
      if (!o.thirdPartyEmotes && ["7tv", "bttv", "ffz"].includes(f.provider)) {
        body.append(document.createTextNode(f.name));
        continue;
      }
      const img = el("img", "emote");
      img.src = f.url;
      img.alt = f.name;
      img.title = f.name;
      img.loading = "lazy";
      body.append(img);
    } else if (f.type === "mention") body.append(el("span", "mention", f.text));
    else {
      const a = el("a", "link", f.text);
      a.href = f.url;
      a.target = "_blank";
      a.rel = "noreferrer";
      body.append(a);
    }
  }
  line.append(" ", body);
  root.append(line);
  return root;
}

export function time(ts: number): string {
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
