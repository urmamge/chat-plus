// OBS Browser Source page: http://127.0.0.1:<port>/overlay/<profile-id>

import "./overlay.css";
import { el, renderMessage, RenderOpts } from "./render";
import { channelKey, ChatEvent, ChatMessage, lines, OverlayProfile, Settings, withDefaults } from "./types";

const profileId = decodeURIComponent(location.pathname.split("/").filter(Boolean).pop() ?? "");
const preview = new URLSearchParams(location.search).has("preview");
const list = el("div", "list");
const pinBox = el("div", "pinned");
pinBox.hidden = true;
const styleEl = el("style");
const customEl = el("style");
const fontLink = el("link");
fontLink.rel = "stylesheet";
document.head.append(fontLink, styleEl, customEl);
document.body.append(list, pinBox);
if (preview) document.body.classList.add("preview");

let P: OverlayProfile | null = null;
let channels = new Set<string>();
let pinned: ChatMessage | null = null;
let realMessages = 0;
/** Settings → Highlights & ignores → Ignored users. Someone ignored in chat stays off stream too. */
let ignored: string[] = [];

function hexA(hex: string, a: number) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

function apply(s: Settings) {
  ignored = lines(s.highlights.ignoredUsers);
  P = s.overlays.find((o) => o.id === profileId) ?? null;
  if (!P) {
    list.replaceChildren(el("div", "missing", `No overlay profile called "${profileId}". Check the URL in Chat+ → Settings → Overlay.`));
    return;
  }
  const tab = s.tabs.find((t) => t.id === P!.tabId) ?? s.tabs[0];
  channels = new Set(tab ? tab.splits.flatMap((sp) => sp.channels.map(channelKey)) : []);

  const systemFonts = ["segoe ui", "arial", "verdana", "tahoma", "consolas", "times new roman", "georgia", "calibri"];
  fontLink.href = P.font && !systemFonts.includes(P.font.toLowerCase())
    ? `https://fonts.googleapis.com/css2?family=${encodeURIComponent(P.font)}:wght@400;600;700;800&display=swap`
    : "";
  const edge = P.outline === "shadow"
    ? "0 2px 3px rgba(0,0,0,.85), 0 0 2px rgba(0,0,0,.6)"
    : P.outline === "outline"
      ? "-1.5px -1.5px 0 #000, 1.5px -1.5px 0 #000, -1.5px 1.5px 0 #000, 1.5px 1.5px 0 #000, 0 2px 2px #000"
      : "none";
  const bg = hexA(P.bgColor, P.bgOpacity);
  styleEl.textContent = `
    :root {
      --font: "${P.font.replace(/"/g, "")}", "Segoe UI", sans-serif;
      --size: ${P.fontSize}px;
      --weight: ${P.fontWeight};
      --text: ${P.textColor};
      --edge: ${edge};
      --bg: ${bg};
    }
    body { ${P.background === "solid" ? "background: var(--bg);" : ""} text-align: ${P.align}; }
    .list {
      mask-image: linear-gradient(to ${P.newestAt === "bottom" ? "bottom" : "top"}, transparent, #000 1.6em);
      justify-content: ${P.newestAt === "bottom" ? "flex-end" : "flex-start"}; align-items: ${P.align === "right" ? "flex-end" : "flex-start"}; }
    .msg { ${P.background === "bubble" ? "background: var(--bg); padding: .25em .55em; border-radius: .45em;" : ""} }
    .pinned { order: ${P.pinPosition === "top" ? -1 : 1}; }
    .msg.anim-slide { animation: slide .3s ease-out; }
    .msg.anim-fade { animation: fade .4s ease-out; }
  `;
  customEl.textContent = P.customCss ?? "";
  renderPin();
}

function opts(): RenderOpts {
  return {
    timestamps: P!.showTimestamps,
    icons: P!.showIcons,
    badges: P!.showBadges,
    thirdPartyEmotes: P!.showEmotes,
    nameMode: P!.nameColor,
    fixedName: P!.fixedNameColor,
    customIcons: P!.customIcons,
    layout: P!.layout,
  };
}

function allowed(m: ChatMessage): boolean {
  if (!P || m.history || m.kind === "system") return false;
  if (!preview || !m.id.startsWith("demo-")) {
    if (!channels.has(m.channel) || !P.platforms[m.platform]) return false;
  }
  if (m.kind !== "chat" && !P.showEvents) return false;
  if (m.kind === "follow" && !P.showFollows) return false;
  if (ignored.includes(m.author.login.toLowerCase()) || ignored.includes(m.author.display.toLowerCase())) return false;
  if (P.hideBots && lines(P.bots).includes(m.author.login.toLowerCase())) return false;
  if (P.hideCommands && m.text.trimStart().startsWith("!")) return false;
  if (P.hideLinks && m.fragments.some((f) => f.type === "link")) return false;
  const text = m.text.toLowerCase();
  if (lines(P.blockedWords).some((w) => text.includes(w))) return false;
  return true;
}

function add(m: ChatMessage) {
  if (!allowed(m)) return;
  const node = renderMessage(m, opts());
  if (P!.animation !== "none") node.classList.add(`anim-${P!.animation}`);
  if (P!.newestAt === "bottom") list.append(node);
  else list.prepend(node);
  while (list.childElementCount > P!.maxMessages) (P!.newestAt === "bottom" ? list.firstElementChild : list.lastElementChild)!.remove();
  if (P!.hideAfter > 0) {
    setTimeout(() => {
      node.classList.add("out");
      setTimeout(() => node.remove(), 500);
    }, P!.hideAfter * 1000);
  }
}

function remove(sel: string) {
  list.querySelectorAll(sel).forEach((n) => n.remove());
}

function renderPin() {
  pinBox.replaceChildren();
  if (!P || !pinned || !P.showPinned) {
    pinBox.hidden = true;
    return;
  }
  pinBox.append(renderMessage({ ...pinned, history: false }, { ...opts(), timestamps: false }));
  pinBox.hidden = false;
}

// Keep the newest messages in view when a pin takes space away from the chat.
new ResizeObserver(() => {
  if (P?.newestAt === "bottom") list.scrollTop = list.scrollHeight;
}).observe(list);

function onData(d: any) {
  if (d.type === "settings") return apply(withDefaults(d.settings));
  if (d.type === "pin") {
    pinned = d.msg;
    return renderPin();
  }
  const ev = d as ChatEvent;
  if (ev.type === "message") {
    if (!ev.msg.history && channels.has(ev.msg.channel)) realMessages++;
    add(ev.msg);
  } else if (ev.type === "delete") remove(`.msg[data-id="${CSS.escape(ev.id)}"]`);
  else if (ev.type === "clearUser") remove(`.msg[data-channel="${CSS.escape(ev.channel)}"][data-user="${CSS.escape(ev.userId)}"]`);
  else if (ev.type === "clearChat") remove(`.msg[data-channel="${CSS.escape(ev.channel)}"]`);
}

function connect() {
  const ws = new WebSocket(`ws://${location.host}/ws`);
  ws.onmessage = (e) => {
    try {
      onData(JSON.parse(e.data));
    } catch (err) {
      console.error(err);
    }
  };
  ws.onclose = () => setTimeout(connect, 2000);
}
connect();

// Preview: test messages so every setting can be seen before going live.
if (preview) {
  const demo: [string, string, string, string, boolean?][] = [
    ["twitch", "pixelpanda", "#1E90FF", "that clutch was insane"],
    ["youtube", "@bananabread", "", "just got here from youtube, what game is this?"],
    ["twitch", "nightowl_mod", "#00FF7F", "it's the new update, check !game", true],
    ["youtube", "@Sam K", "", "keep it up, love the streams"],
    ["twitch", "cowboy_dan", "#FF69B4", "no way he missed that"],
  ];
  let i = 0;
  const tick = () => {
    if (realMessages > 3) return;
    const [platform, name, color, text, mod] = demo[i % demo.length];
    const paid = i % demo.length === 3;
    add({
      id: `demo-${i}`, platform: platform as ChatMessage["platform"], channel: "demo", ts: Date.now(),
      author: { id: name, login: name.replace("@", "").toLowerCase(), display: name, color: color || null, badges: mod ? [{ id: "moderator", title: "Moderator", url: null }] : [], isMod: !!mod, isBroadcaster: false },
      fragments: [{ type: "text", text }], text, kind: paid ? "paid" : "chat", action: false, firstMsg: false,
      eventText: paid ? "£5.00 Super Chat" : null, replyTo: null, history: false,
    });
    i++;
  };
  // Wait for the first settings so the test messages use this profile's style.
  const wait = setInterval(() => {
    if (!P) return;
    clearInterval(wait);
    // A sample pin, so the preview shows where pinned messages go.
    if (!pinned) {
      pinned = {
        id: "demo-pin", platform: "youtube", channel: "demo", ts: Date.now(),
        author: { id: "pin", login: "leah", display: "@Leah", color: null, badges: [], isMod: false, isBroadcaster: false },
        fragments: [{ type: "text", text: "are you doing the challenge later?" }], text: "are you doing the challenge later?",
        kind: "chat", action: false, firstMsg: false, eventText: null, replyTo: null, history: false,
      };
      renderPin();
    }
    for (let k = 0; k < 4; k++) tick();
    setInterval(tick, 2200);
  }, 100);
}
