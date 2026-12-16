// The settings window (opened from the gear in the main window).

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { disable as autostartOff, enable as autostartOn, isEnabled as autostartIsOn } from "@tauri-apps/plugin-autostart";
import { el, platformIcon } from "./render";
import { STREAM } from "./edition";
import { APP_NAME, notesLink, updateButton, UpdateInfo } from "./update";
import { ACTIVITY, ActivityKind, defaultOverlay, OverlayProfile, Platform, PLATFORMS, Settings, uid, withDefaults } from "./types";

let S: Settings;
let accounts: { twitch: string | null; youtube: string | null; saveError?: string | null } = { twitch: null, youtube: null };
/** Whether this build has Chat+'s own Twitch/Google app IDs built in. */
let builtin = { twitch: false, youtube: false };
let page = "general";
let profileId = "";
let content: HTMLElement;
let nav: HTMLElement;

let saveTimer = 0;
function save() {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => invoke("save_settings", { settings: S }).catch(console.error), 200);
}

// ---------------------------------------------------------------- form helpers

function field(label: string, control: HTMLElement, hint?: string): HTMLElement {
  const l = el("label", "field");
  l.append(el("span", "", label), control);
  if (hint) l.append(el("small", "muted", hint));
  return l;
}

function text(label: string, get: () => string, set: (v: string) => void, o: { placeholder?: string; password?: boolean; hint?: string } = {}) {
  const i = el("input");
  i.value = get();
  if (o.placeholder) i.placeholder = o.placeholder;
  if (o.password) i.type = "password";
  i.oninput = () => (set(i.value), save());
  return field(label, i, o.hint);
}

function area(label: string, get: () => string, set: (v: string) => void, hint?: string, rows = 3) {
  const t = el("textarea");
  t.rows = rows;
  t.value = get();
  t.oninput = () => (set(t.value), save());
  return field(label, t, hint);
}

function num(label: string, get: () => number, set: (v: number) => void, min: number, max: number, hint?: string) {
  const i = el("input");
  i.type = "number";
  i.min = String(min);
  i.max = String(max);
  i.value = String(get());
  i.onchange = () => {
    const n = Math.max(min, Math.min(max, Number(i.value) || min));
    i.value = String(n);
    set(n);
    save();
  };
  return field(label, i, hint);
}

function range(label: string, get: () => number, set: (v: number) => void, min: number, max: number, step: number, unit = "") {
  const wrap = el("div", "range");
  const i = el("input");
  i.type = "range";
  i.min = String(min);
  i.max = String(max);
  i.step = String(step);
  i.value = String(get());
  const out = el("output", "", `${get()}${unit}`);
  i.oninput = () => {
    out.textContent = `${i.value}${unit}`;
    set(Number(i.value));
    save();
  };
  wrap.append(i, out);
  return field(label, wrap);
}

function check(label: string, get: () => boolean, set: (v: boolean) => void) {
  const l = el("label", "check");
  const i = el("input");
  i.type = "checkbox";
  i.checked = get();
  i.onchange = () => (set(i.checked), save());
  l.append(i, label);
  return l;
}

function select<T extends string>(label: string, options: [T, string][], get: () => T, set: (v: T) => void) {
  const s = el("select");
  for (const [v, l] of options) s.append(Object.assign(el("option", "", l), { value: v }));
  s.value = get();
  s.onchange = () => (set(s.value as T), save());
  return field(label, s);
}

function color(label: string, get: () => string, set: (v: string) => void) {
  const i = el("input");
  i.type = "color";
  i.value = get();
  i.oninput = () => (set(i.value), save());
  return field(label, i);
}

function section(title: string, ...children: HTMLElement[]) {
  const s = el("section", "set-section");
  s.append(el("h2", "", title), ...children);
  return s;
}

function grid(...children: HTMLElement[]) {
  const g = el("div", "set-grid");
  g.append(...children);
  return g;
}

function row(...children: HTMLElement[]) {
  const g = el("div", "set-row");
  g.append(...children);
  return g;
}

function link(label: string, url: string) {
  const a = el("a", "", label);
  a.href = url;
  a.onclick = (e) => {
    e.preventDefault();
    invoke("open_link", { url });
  };
  return a;
}

function para(...parts: (string | HTMLElement)[]) {
  const p = el("p", "muted");
  p.append(...parts);
  return p;
}

// ---------------------------------------------------------------- pages

const PAGES: [string, string][] = [
  ["general", "General"],
  ["accounts", "Accounts"],
  ["highlights", "Highlights & ignores"],
  ["overlay", "Overlay"],
  ["about", "About"],
];

function generalPage() {
  const g = S.general;
  // Start-at-login lives in the OS (Windows Run key / XDG autostart entry), not the settings file.
  const isWin = navigator.userAgent.includes("Windows");
  const auto = el("label", "check");
  const autoBox = el("input");
  autoBox.type = "checkbox";
  autoBox.disabled = true;
  autostartIsOn().then((on) => ((autoBox.checked = on), (autoBox.disabled = false))).catch(() => {});
  const autoErr = el("span", "error-text");
  autoBox.onchange = async () => {
    autoErr.textContent = "";
    try {
      await (autoBox.checked ? autostartOn() : autostartOff());
    } catch (e) {
      autoBox.checked = !autoBox.checked;
      autoErr.textContent = String(e);
    }
  };
  auto.append(autoBox, isWin ? "Start Chat+ when Windows starts" : "Start Chat+ when you log in", autoErr);
  return [
    el("h1", "", "General"),
    section("Window", auto, check("Keep Chat+ on top of other windows (also the pin button in the tab bar)", () => g.alwaysOnTop, (v) => (g.alwaysOnTop = v))),
    section(
      "Chat",
      grid(
        num("Width of each chat (px)", () => g.chatWidth, (v) => (g.chatWidth = v), 240, 800, "Twitch's own chat is 340. Opening a split widens the window by this much."),
        num("Chat text size (px)", () => g.fontSize, (v) => (g.fontSize = v), 10, 24, STREAM ? "Only the chat; the Stream screen keeps its own size." : undefined),
      ),
      check("Show timestamps", () => g.timestamps, (v) => (g.timestamps = v)),
      check("Show 7TV, BTTV and FFZ emotes", () => g.thirdPartyEmotes, (v) => (g.thirdPartyEmotes = v)),
      check("In combined chats, send to every signed-in platform by default", () => g.sendToAllByDefault, (v) => (g.sendToAllByDefault = v)),
    ),
    section(
      "Twitch activity feed",
      para("Things from your Twitch activity feed that don't come through chat on their own. They turn up in your own channel's chat while you're signed in. Subs, gift subs, raids and cheers are always there."),
      ...(Object.entries(ACTIVITY) as [ActivityKind, string][]).map(([k, label]) => check(label, () => S.activity[k], (v) => (S.activity[k] = v))),
    ),
    section(
      "Logs",
      check("Save chat logs", () => g.logging, (v) => (g.logging = v)),
      row(Object.assign(el("button", "", "Open logs folder"), { onclick: () => invoke("open_logs") })),
    ),
    section(
      "Keyboard shortcuts",
      para("Ctrl+T new tab · Ctrl+W close chat/tab · Ctrl+Tab next tab · Ctrl+F search · Ctrl+, settings · Tab completes names (and :emotes) · Up/Down repeats sent messages · right-click a message for reply, pin to stream and delete."),
    ),
  ];
}

function accountsPage() {
  const a = S.accounts;
  const status = (p: "twitch" | "youtube") => {
    const box = el("div", "acct");
    const name = accounts[p];
    const head = el("div", "acct-head");
    head.append(platformIcon(p), el("strong", "", name ? `${PLATFORMS[p].label} · ${name}` : PLATFORMS[p].label));
    head.append(el("span", name ? "ok" : "muted", name ? "Signed in" : "Read only"));
    const btn = el("button", name ? "" : "primary", name ? "Sign out" : "Sign in");
    const out = el("div", "acct-out");
    btn.onclick = async () => {
      out.textContent = "";
      if (name) return invoke("logout", { platform: p });
      try {
        if (p === "twitch") {
          const r = await invoke<{ userCode: string; uri: string }>("twitch_login", { clientId: a.twitchClientId.trim() || null });
          out.append("Your browser opened ", link(r.uri, r.uri), ". If it asks for a code, enter ");
          out.append(el("strong", "code", r.userCode), ". This page updates when you're done.");
        } else {
          out.textContent = "Finish signing in in your browser…";
          await invoke("youtube_login");
          out.textContent = "";
        }
      } catch (e) {
        out.textContent = String(e);
        out.className = "acct-out error-text";
      }
    };
    head.append(btn);
    box.append(head, out);
    if (p === "twitch" && name) {
      invoke<boolean>("twitch_needs_relogin").then((needs) => {
        if (needs) box.append(el("div", "warn", "This version of Chat+ can also change chat modes and show the chatter list, which needs extra Twitch permissions. Sign out and sign in again to allow them."));
      });
    }
    return box;
  };
  const isWin = navigator.userAgent.includes("Windows");
  const saveWarn = accounts.saveError
    ? [el("div", "warn", `Couldn't save your login to ${isWin ? "Windows Credential Manager" : "the system keyring"} (${accounts.saveError}), so it only lasts until Chat+ closes.${isWin ? "" : " Make sure KWallet or GNOME Keyring is installed and running, then sign in again."}`)]
    : [];
  return [
    el("h1", "", "Accounts"),
    ...saveWarn,
    para("Reading chat never needs an account. Sign in only where you want to send messages or moderate. Logins are stored in " + (isWin ? "Windows Credential Manager" : "your system keyring") + ", not in the settings file."),
    builtin.twitch
      ? section("Twitch", status("twitch"), para("Click Sign in, then approve Chat+ on the Twitch page that opens."))
      : section(
          "Twitch",
          status("twitch"),
          text("Client ID", () => a.twitchClientId, (v) => (a.twitchClientId = v.trim()), { placeholder: "from dev.twitch.tv" }),
          para(
            "One-time setup: go to ", link("dev.twitch.tv/console/apps", "https://dev.twitch.tv/console/apps"),
            ", click Register Your Application, set OAuth Redirect URL to http://localhost, Category to Chat Bot and Client Type to Public. Copy the Client ID here, then Sign in.",
          ),
        ),
    builtin.youtube
      ? section(
          "YouTube",
          status("youtube"),
          para(
            "Click Sign in and pick your channel on Google's page. Google will say it hasn't verified Chat+: click Advanced, then Go to Chat+. ",
            "Sending uses YouTube's daily API allowance (about 200 messages a day); reading chat doesn't use any.",
          ),
        )
      : section(
          "YouTube",
          status("youtube"),
          grid(
            text("OAuth client ID", () => a.youtubeClientId, (v) => (a.youtubeClientId = v.trim())),
            text("Client secret", () => a.youtubeClientSecret, (v) => (a.youtubeClientSecret = v.trim()), { password: true }),
          ),
          para(
            "One-time setup in ", link("Google Cloud Console", "https://console.cloud.google.com/"),
            ": create a project, enable YouTube Data API v3, set up the OAuth consent screen, then create an OAuth client ID of type Desktop app and paste the ID and secret here.",
          ),
        ),
  ];
}

function highlightsPage() {
  const h = S.highlights;
  return [
    el("h1", "", "Highlights & ignores"),
    section(
      "Highlights",
      para("Messages that mention your signed-in names are always highlighted."),
      area("Also highlight these words (one per line)", () => h.words, (v) => (h.words = v)),
      check("Highlight first-time chatters (Twitch)", () => h.firstTime, (v) => (h.firstTime = v)),
    ),
    section(
      "Ignores",
      area("Ignored users (one per line)", () => h.ignoredUsers, (v) => (h.ignoredUsers = v), "Hidden on the overlay too."),
      area("Hide messages containing (one per line)", () => h.ignoredPhrases, (v) => (h.ignoredPhrases = v)),
    ),
  ];
}

const FONTS = ["Nunito", "Inter", "Roboto", "Poppins", "Montserrat", "Lato", "Open Sans", "Rubik", "Oswald", "Bebas Neue", "Fredoka", "Baloo 2", "Comic Neue", "Press Start 2P", "Segoe UI", "Arial"];

let overlayPort: number | null = null;
let overlayError: string | null = null;

function overlayPage() {
  const out: HTMLElement[] = [el("h1", "", "Overlay")];
  if (!S.tabs.length) {
    out.push(para("Add a tab in the main window first. The overlay shows the chat from one of your tabs."));
    return out;
  }
  if (!S.overlays.length) {
    S.overlays.push(defaultOverlay(S.tabs[0].id));
    save();
  }
  let p = S.overlays.find((o) => o.id === profileId) ?? S.overlays[0];
  profileId = p.id;

  // profile bar
  const bar = el("div", "set-row");
  const sel = el("select");
  for (const o of S.overlays) sel.append(Object.assign(el("option", "", o.name), { value: o.id }));
  sel.value = p.id;
  sel.onchange = () => ((profileId = sel.value), show("overlay"));
  const newBtn = el("button", "", "New");
  newBtn.onclick = () => {
    const name = prompt("Name for the new overlay profile", "Vertical");
    if (!name) return;
    const o = { ...structuredClone(p), name, id: slug(name) };
    S.overlays.push(o);
    profileId = o.id;
    save();
    show("overlay");
  };
  const ren = el("button", "", "Rename");
  ren.onclick = () => {
    const name = prompt("Rename overlay profile", p.name);
    if (!name) return;
    p.name = name;
    save();
    show("overlay");
  };
  const del = el("button", "danger", "Delete");
  del.disabled = S.overlays.length < 2;
  del.onclick = () => {
    if (!confirm(`Delete the overlay "${p.name}"? Any OBS source using its URL will go blank.`)) return;
    S.overlays = S.overlays.filter((o) => o !== p);
    profileId = S.overlays[0].id;
    save();
    show("overlay");
  };
  bar.append(field("Profile", sel), newBtn, ren, del);
  out.push(bar);

  // URL
  const url = overlayPort ? `http://127.0.0.1:${overlayPort}/overlay/${p.id}` : "";
  const urlRow = el("div", "url-row");
  if (overlayError) urlRow.append(el("span", "error-text", overlayError));
  else {
    urlRow.append(el("span", "muted", "OBS Browser Source URL"), el("code", "", url));
    const copy = el("button", "primary", "Copy URL");
    copy.onclick = () => {
      navigator.clipboard.writeText(url);
      copy.textContent = "Copied";
      setTimeout(() => (copy.textContent = "Copy URL"), 1500);
    };
    urlRow.append(copy);
  }
  out.push(urlRow, para("In OBS: Sources → + → Browser, paste the URL, set the size (e.g. 400×600). Leave \"Custom CSS\" in OBS empty; style it here instead."));

  const wrap = el("div", "overlay-wrap");
  const form = el("div", "overlay-form");
  const preview = el("div", "overlay-preview");
  const set = <K extends keyof OverlayProfile>(k: K) => (v: OverlayProfile[K]) => (p[k] = v);
  const get = <K extends keyof OverlayProfile>(k: K) => () => p[k];

  const fontInput = el("input");
  fontInput.value = p.font;
  fontInput.setAttribute("list", "fonts");
  const dl = el("datalist");
  dl.id = "fonts";
  for (const f of FONTS) dl.append(Object.assign(el("option"), { value: f }));
  fontInput.oninput = () => ((p.font = fontInput.value), save());

  const iconInputs = (["twitch", "youtube"] as Platform[]).map((pl) => {
    const r = el("div", "icon-pick");
    const prevImg = p.customIcons[pl] ? Object.assign(el("img", "pi"), { src: p.customIcons[pl] }) : platformIcon(pl);
    const f = el("input");
    f.type = "file";
    f.accept = "image/*";
    f.onchange = () => {
      const file = f.files?.[0];
      if (!file) return;
      if (file.size > 300_000) return alert("Pick an image under 300 KB.");
      const rd = new FileReader();
      rd.onload = () => {
        p.customIcons[pl] = String(rd.result);
        save();
        show("overlay");
      };
      rd.readAsDataURL(file);
    };
    const clear = el("button", "", "Default");
    clear.onclick = () => ((p.customIcons[pl] = ""), save(), show("overlay"));
    r.append(prevImg, el("span", "", PLATFORMS[pl].label), f, clear);
    return r;
  });

  form.append(
    section(
      "Source",
      select("Tab to show", S.tabs.map((t) => [t.id, t.name] as [string, string]), get("tabId"), set("tabId")),
      row(...(["twitch", "youtube"] as Platform[]).map((pl) => check(PLATFORMS[pl].label, () => p.platforms[pl], (v) => (p.platforms[pl] = v)))),
    ),
    section(
      "Look",
      grid(
        select("Background", [["transparent", "Transparent"], ["solid", "Solid panel"], ["bubble", "Bubble per message"]], get("background"), set("background")),
        color("Background colour", get("bgColor"), set("bgColor")),
        range("Background opacity", get("bgOpacity"), set("bgOpacity"), 0, 1, 0.05),
        field("Font (any Google font or installed font)", fontInput),
        range("Text size", get("fontSize"), set("fontSize"), 12, 64, 1, " px"),
        select("Weight", [["400", "Regular"], ["600", "Semibold"], ["700", "Bold"], ["800", "Extra bold"]], () => String(p.fontWeight) as "400", (v) => (p.fontWeight = Number(v))),
        color("Text colour", get("textColor"), set("textColor")),
        select("Text edge", [["shadow", "Shadow"], ["outline", "Outline"], ["none", "None"]], get("outline"), set("outline")),
        select("Name colour", [["user", "Chatter's own colour"], ["platform", "Platform colour"], ["fixed", "One colour"]], get("nameColor"), set("nameColor")),
        color("Fixed name colour", get("fixedNameColor"), set("fixedNameColor")),
        select("Layout", [["inline", "Name and message on one line"], ["stacked", "Name above message"]], get("layout"), set("layout")),
        select("Alignment", [["left", "Left"], ["right", "Right"]], get("align"), set("align")),
      ),
      dl,
      row(
        check("Platform icons", get("showIcons"), set("showIcons")),
        check("Badges", get("showBadges"), set("showBadges")),
        check("7TV / BTTV / FFZ emotes", get("showEmotes"), set("showEmotes")),
        check("Timestamps", get("showTimestamps"), set("showTimestamps")),
      ),
      el("h3", "", "Custom platform icons"),
      ...iconInputs,
    ),
    section(
      "Behaviour",
      grid(
        num("Hide messages after (seconds, 0 = never)", get("hideAfter"), set("hideAfter"), 0, 3600),
        num("Most messages on screen", get("maxMessages"), set("maxMessages"), 1, 100),
        select("Animation", [["slide", "Slide in"], ["fade", "Fade in"], ["none", "None"]], get("animation"), set("animation")),
        select("Newest message", [["bottom", "At the bottom"], ["top", "At the top"]], get("newestAt"), set("newestAt")),
      ),
    ),
    section(
      "Filters & events",
      row(
        check("Hide bots", get("hideBots"), set("hideBots")),
        check("Hide !commands", get("hideCommands"), set("hideCommands")),
        check("Hide messages with links", get("hideLinks"), set("hideLinks")),
      ),
      check("Show Super Chats, bits, subs, memberships, raids and activity feed events as highlighted cards", get("showEvents"), set("showEvents")),
      check("Show follows too (they pile up fast during a raid)", get("showFollows"), set("showFollows")),
      grid(
        area("Bot names (one per line)", get("bots"), set("bots")),
        area("Blocked words (one per line)", get("blockedWords"), set("blockedWords")),
      ),
    ),
    section(
      "Pinned messages",
      para("Right-click a message in the main window and choose \"Show on stream\" to pin it big on the overlay."),
      row(
        check("Show pinned messages", get("showPinned"), set("showPinned")),
        select("Position", [["top", "Top"], ["bottom", "Bottom"]], get("pinPosition"), set("pinPosition")),
      ),
    ),
    section("Custom CSS", area("Applied last, for anything the options don't cover", get("customCss"), set("customCss"), "Classes: .msg, .name, .body, .emote, .pi, .badge, .event-head, .pinned", 5)),
  );

  if (url) {
    const frame = el("iframe");
    frame.src = `${url}?preview=1`;
    frame.title = "Overlay preview";
    const tools = el("div", "set-row");
    tools.append(el("strong", "", "Live preview"), el("span", "muted", "Checkerboard = transparent. Test messages appear until real chat arrives."));
    preview.append(tools, frame);
  }
  wrap.append(form, preview);
  out.push(wrap);
  return out;
}

function slug(name: string) {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || uid();
  return S.overlays.some((o) => o.id === s) ? `${s}-${uid().slice(0, 4)}` : s;
}

const KOFI = "https://ko-fi.com/urmamge";

function updatesSection() {
  const out = el("div", "set-row");
  const now = el("button", "", "Check now");
  now.onclick = async () => {
    now.disabled = true;
    out.replaceChildren(el("span", "muted", "Checking…"));
    try {
      const u = await invoke<UpdateInfo | null>("check_update");
      if (!u) out.replaceChildren(el("span", "muted", "You're on the latest version."));
      else {
        const err = el("span", "error-text");
        out.replaceChildren(el("span", "", `${APP_NAME} ${u.version} is out.`), notesLink(u), updateButton(u, err), err);
      }
    } catch (e) {
      out.replaceChildren(el("span", "error-text", `Couldn't check: ${e}`));
    }
    now.disabled = false;
  };
  return section(
    "Updates",
    check("Check for updates when it starts", () => S.general.checkUpdates, (v) => (S.general.checkUpdates = v)),
    row(now),
    out,
  );
}

function aboutPage() {
  const kofi = el("button", "kofi", "Support on Ko-fi");
  kofi.onclick = () => invoke("open_link", { url: KOFI });
  return [
    el("h1", "", STREAM ? "About Stream Manager" : "About Chat+"),
    para(STREAM
      ? `Stream Manager ${__APP_VERSION__} · Chat+ (Twitch and YouTube chat in one window, with a built-in OBS overlay) plus a Stream screen for your title, category and viewer counts.`
      : `Chat+ ${__APP_VERSION__} · Twitch and YouTube chat in one window, with a built-in OBS overlay.`),
    updatesSection(),
    section(
      "Support " + (STREAM ? "Stream Manager" : "Chat+"),
      para("It's free, and made in my spare time. If it's useful to you and you want to chip in, there's a Ko-fi."),
      kofi,
    ),
    section(
      "Credits",
      para(
        "Chat+ is inspired by ", link("Chatterino", "https://chatterino.com"),
        ", the Twitch chat client it's modelled on: the tabs, splits, user cards and keyboard habits all come from there. Chat+ isn't affiliated with the Chatterino team; if you only need Twitch, go use theirs.",
      ),
      para(
        "Emotes from ", link("7TV", "https://7tv.app"), ", ", link("BetterTTV", "https://betterttv.com"), " and ", link("FrankerFaceZ", "https://www.frankerfacez.com"),
        ". Twitch chat history from ", link("recent-messages", "https://recent-messages.robotty.de"), ".",
      ),
    ),
  ];
}

function show(p: string) {
  page = PAGES.some(([id]) => id === p) ? p : "general";
  for (const b of nav.querySelectorAll("button")) b.classList.toggle("active", b.dataset.page === page);
  const builders: Record<string, () => HTMLElement[]> = {
    general: generalPage, accounts: accountsPage, highlights: highlightsPage, overlay: overlayPage, about: aboutPage,
  };
  const scroll = content.scrollTop;
  content.replaceChildren(...builders[page]());
  content.scrollTop = scroll;
}

export async function startSettings(initial: string) {
  document.body.classList.add("settings-window");
  S = withDefaults(await invoke("get_settings"));
  accounts = await invoke("get_accounts");
  builtin = await invoke("builtin_clients");
  const info = await invoke<{ port: number | null; error: string | null }>("overlay_info");
  overlayPort = info.port;
  overlayError = info.error;

  const root = document.getElementById("app")!;
  nav = el("nav", "set-nav");
  for (const [id, label] of PAGES) {
    const b = el("button", "", label);
    b.dataset.page = id;
    b.onclick = () => {
      content.scrollTop = 0;
      show(id);
    };
    nav.append(b);
  }
  nav.append(link("Support on Ko-fi", KOFI));
  content = el("div", "set-content");
  root.append(nav, content);
  show(initial);

  await listen<Settings>("settings-changed", (e) => {
    // Our own saves echo back; only adopt changes made elsewhere (e.g. tabs added in the main window).
    const next = withDefaults(e.payload);
    S.activeTab = next.activeTab;
    if (S.general.alwaysOnTop !== next.general.alwaysOnTop) {
      S.general.alwaysOnTop = next.general.alwaysOnTop;
      if (page === "general") show(page);
    }
    if (page !== "highlights") S.highlights = next.highlights;
    if (JSON.stringify(next.tabs) !== JSON.stringify(S.tabs)) {
      S.tabs = next.tabs;
      if (page === "overlay") show(page);
    }
  });
  await listen("accounts-changed", async () => {
    accounts = await invoke("get_accounts");
    if (page === "accounts") show(page);
  });
  await listen<string>("settings-page", (e) => show(e.payload));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") getCurrentWebviewWindow().close();
  });
}
