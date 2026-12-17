// Stream Manager's Stream screen: the signed-in accounts' title, category and tags on Twitch and
// YouTube, changed together, plus their live viewer counts. Opens as its own window (or the OBS
// "Stream" dock); the Chat+ screen stays the chat.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { WebviewWindow } from "@tauri-apps/api/webviewWindow";
import { el, platformIcon } from "./render";
import { iconBtn, onMaximizedChange, tbBrand, windowControls } from "./titlebar";
import { updateBar, watchForUpdates } from "./update";

type Category = { id: string; name: string };
type TwitchInfo = {
  login: string; title: string; category: Category | null; tags: string[];
  live: boolean; viewers: number | null; startedAt: string | null;
};
type YoutubeInfo = {
  name: string; videoId: string | null; status?: "active" | "upcoming"; title?: string; description?: string;
  categoryId?: string; live?: boolean; viewers?: number | null; scheduledStart?: string | null;
};
type Part<T> = T | { error: string } | null;
type Info = { twitch: Part<TwitchInfo>; youtube: Part<YoutubeInfo> };
type Viewers = { twitch: { live: boolean; viewers: number | null } | null; youtube: { live: boolean; viewers: number | null } | null };

/** A saved stream setup. Applying one fills the form; "Update stream" sends it. */
interface Preset {
  name: string;
  title: string;
  twitchCategory: Category | null;
  twitchTags: string[];
  youtubeDescription: string;
  youtubeCategoryId: string;
}

const obs = !!(window as unknown as { __CHATPLUS_OBS__?: boolean }).__CHATPLUS_OBS__;
const TWITCH_MAX = 140;
const YOUTUBE_MAX = 100;

let info: Info = { twitch: null, youtube: null };
let presets: Preset[] = [];
let ytCategories: { id: string; title: string }[] = [];
let twitchRelogin = false;
/** One title for both platforms (remembered on this computer). */
let sameTitle = localStorage.getItem("stream.sameTitle") !== "0";

/** What's in the form. */
const form = {
  title: "",
  twitchTitle: "",
  twitchCategory: null as Category | null,
  twitchTags: [] as string[],
  youtubeTitle: "",
  youtubeDescription: "",
  youtubeCategoryId: "",
};

let root: HTMLElement;
let viewersEl: HTMLElement;
let resultEl: HTMLElement;

const ok = <T,>(p: Part<T>): p is T => !!p && !("error" in (p as object));
const errOf = (p: Part<unknown>) => (p && "error" in (p as object) ? (p as { error: string }).error : null);

function openSettings(page?: string) {
  if (obs) return void invoke("open_window", { kind: "settings", page });
  WebviewWindow.getByLabel("settings").then((w) => {
    if (w) return w.setFocus();
    new WebviewWindow("settings", {
      url: `index.html#settings${page ? "/" + page : ""}`, title: "Stream Manager Settings", width: 980, height: 780, minWidth: 640, minHeight: 480,
    });
  });
}
const openAccounts = () => openSettings("accounts");

// ---------------------------------------------------------------- loading

/** Fills the form from what the platforms have now. */
function fillForm() {
  const t = ok(info.twitch) ? info.twitch : null;
  const y = ok(info.youtube) && info.youtube.videoId ? info.youtube : null;
  form.twitchTitle = t?.title ?? "";
  form.twitchCategory = t?.category ?? null;
  form.twitchTags = t?.tags ?? [];
  form.youtubeTitle = y?.title ?? "";
  form.youtubeDescription = y?.description ?? "";
  form.youtubeCategoryId = y?.categoryId ?? "";
  form.title = form.twitchTitle || form.youtubeTitle;
}

async function load() {
  root.classList.add("loading");
  try {
    info = await invoke<Info>("stream_info");
  } catch (e) {
    info = { twitch: { error: String(e) }, youtube: { error: String(e) } };
  }
  twitchRelogin = ok(info.twitch) ? await invoke<boolean>("twitch_needs_relogin").catch(() => false) : false;
  if (ok(info.youtube) && !ytCategories.length) ytCategories = await invoke<typeof ytCategories>("youtube_categories").catch(() => []);
  fillForm();
  root.classList.remove("loading");
  render();
}

async function pollViewers() {
  const videoId = ok(info.youtube) ? info.youtube.videoId : null;
  try {
    const v = await invoke<Viewers>("stream_viewers", { videoId });
    if (ok(info.twitch) && v.twitch) Object.assign(info.twitch, v.twitch);
    if (ok(info.youtube) && v.youtube) Object.assign(info.youtube, v.youtube);
    renderViewers();
  } catch (e) {
    console.error(e);
  }
}

// ---------------------------------------------------------------- viewers

function renderViewers() {
  viewersEl.replaceChildren();
  const rows: [string, "twitch" | "youtube", boolean, number | null | undefined][] = [];
  if (ok(info.twitch)) rows.push(["Twitch", "twitch", info.twitch.live, info.twitch.viewers]);
  if (ok(info.youtube)) rows.push(["YouTube", "youtube", !!info.youtube.live, info.youtube.viewers]);
  let total = 0;
  for (const [label, p, live, n] of rows) {
    const box = el("div", `vc${live ? " live" : ""}`);
    const head = el("div", "vc-head");
    head.append(platformIcon(p), label);
    if (live) head.append(el("span", "vc-live", "LIVE"));
    box.append(head, el("div", "vc-num", live && n != null ? n.toLocaleString() : live ? "–" : "Offline"));
    if (live && n != null) total += n;
    viewersEl.append(box);
  }
  if (rows.length > 1) {
    const box = el("div", "vc total");
    box.append(el("div", "vc-head", "Total"), el("div", "vc-num", rows.some((r) => r[2]) ? total.toLocaleString() : "Offline"));
    viewersEl.append(box);
  }
  if (!rows.length) viewersEl.append(el("p", "muted", "Sign in to Twitch or YouTube to see viewer counts."));
}

// ---------------------------------------------------------------- form

function field(label: string, control: HTMLElement, hint?: HTMLElement | string) {
  const l = el("label", "field");
  l.append(el("span", "", label), control);
  if (hint) l.append(typeof hint === "string" ? el("small", "muted", hint) : hint);
  return l;
}

/** A title box with a live character count against `max`. */
function titleInput(get: () => string, set: (v: string) => void, max: number, label: string, note?: () => string) {
  const i = el("input");
  i.value = get();
  i.maxLength = max;
  const count = el("small", "muted");
  const upd = () => {
    const n = [...i.value].length;
    const extra = note?.() ?? "";
    count.textContent = `${n}/${max}${extra}`;
    count.classList.toggle("error-text", extra !== "");
  };
  i.oninput = () => (set(i.value), upd());
  upd();
  return field(label, i, count);
}

/** Twitch category search: type, pick from the list. */
function categoryPicker() {
  const wrap = el("div", "cat-pick");
  const i = el("input");
  i.placeholder = "Search categories…";
  i.value = form.twitchCategory?.name ?? "";
  const list = el("div", "cat-list");
  list.hidden = true;
  let timer = 0;
  let seq = 0;
  i.oninput = () => {
    clearTimeout(timer);
    const q = i.value.trim();
    if (!q) {
      form.twitchCategory = null;
      list.hidden = true;
      return;
    }
    timer = window.setTimeout(async () => {
      const mine = ++seq;
      const found = await invoke<(Category & { art: string | null })[]>("twitch_categories", { query: q }).catch(() => []);
      if (mine !== seq) return;
      list.replaceChildren();
      for (const c of found) {
        const b = el("button", "cat-item");
        if (c.art) {
          const img = el("img");
          img.src = c.art;
          img.alt = "";
          b.append(img);
        }
        b.append(el("span", "", c.name));
        b.onmousedown = (e) => e.preventDefault();
        b.onclick = () => {
          form.twitchCategory = { id: c.id, name: c.name };
          i.value = c.name;
          list.hidden = true;
        };
        list.append(b);
      }
      if (!found.length) list.append(el("div", "muted cat-none", "No categories found"));
      list.hidden = false;
    }, 250);
  };
  i.onblur = () => {
    list.hidden = true;
    // Typed something but didn't pick: go back to the chosen category.
    i.value = form.twitchCategory?.name ?? "";
  };
  wrap.append(i, list);
  return field("Category", wrap);
}

function tagsInput() {
  const i = el("input");
  i.value = form.twitchTags.join(", ");
  i.placeholder = "English, Speedrun, …";
  const hint = el("small", "muted");
  const upd = () => {
    const tags = i.value.split(/[,\n]/).map((t) => t.trim()).filter(Boolean);
    form.twitchTags = tags;
    const bad = tags.find((t) => t.length > 25 || /[^\p{L}\p{N}]/u.test(t));
    hint.textContent = bad
      ? `"${bad}": tags are letters and numbers only, up to 25 characters`
      : tags.length > 10 ? "Twitch allows up to 10 tags" : `${tags.length}/10, separated by commas`;
    hint.classList.toggle("error-text", !!bad || tags.length > 10);
  };
  i.oninput = upd;
  upd();
  return field("Tags", i, hint);
}

function platformHead(p: "twitch" | "youtube", label: string, sub?: string) {
  const h = el("h2", "plat-head");
  h.append(platformIcon(p), label);
  if (sub) h.append(el("span", "muted plat-sub", sub));
  return h;
}

function notSignedIn(p: "twitch" | "youtube") {
  const d = el("div", "plat-note");
  const b = el("button", "", "Sign in");
  b.onclick = openAccounts;
  d.append(el("span", "muted", `Not signed in to ${p === "twitch" ? "Twitch" : "YouTube"}.`), b);
  return d;
}

function twitchSection() {
  const s = el("section", "set-section");
  const t = info.twitch;
  s.append(platformHead("twitch", "Twitch", ok(t) ? t.login : undefined));
  if (!t) return s.append(notSignedIn("twitch")), s;
  if (!ok(t)) return s.append(el("p", "error-text", errOf(t)!)), s;
  if (twitchRelogin) {
    const d = el("div", "plat-note warn");
    const b = el("button", "", "Open Accounts");
    b.onclick = openAccounts;
    d.append(el("span", "", "Stream Manager needs one more Twitch permission to change your title and category. Sign out of Twitch and sign in again."), b);
    s.append(d);
  }
  if (!sameTitle) s.append(titleInput(() => form.twitchTitle, (v) => (form.twitchTitle = v), TWITCH_MAX, "Title"));
  s.append(categoryPicker(), tagsInput());
  return s;
}

function youtubeSection() {
  const s = el("section", "set-section");
  const y = info.youtube;
  if (!y) return s.append(platformHead("youtube", "YouTube"), notSignedIn("youtube")), s;
  if (!ok(y)) return s.append(platformHead("youtube", "YouTube"), el("p", "error-text", errOf(y)!)), s;
  if (!y.videoId) {
    s.append(
      platformHead("youtube", "YouTube", y.name),
      el("p", "muted", "YouTube has no live or upcoming stream to edit yet. Go live once with your stream key (or schedule a stream in YouTube Studio), then press Refresh."),
    );
    return s;
  }
  const when = y.status === "active" ? "live now" : y.scheduledStart ? `upcoming · ${new Date(y.scheduledStart).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}` : "upcoming";
  s.append(platformHead("youtube", "YouTube", `${y.name} · ${when}`));
  if (!sameTitle) s.append(titleInput(() => form.youtubeTitle, (v) => (form.youtubeTitle = v), YOUTUBE_MAX, "Title"));
  const d = el("textarea");
  d.rows = 5;
  d.value = form.youtubeDescription;
  d.oninput = () => (form.youtubeDescription = d.value);
  s.append(field("Description", d));
  const c = el("select");
  for (const cat of ytCategories) {
    const o = el("option", "", cat.title);
    o.value = cat.id;
    c.append(o);
  }
  if (form.youtubeCategoryId && !ytCategories.some((x) => x.id === form.youtubeCategoryId)) {
    const o = el("option", "", `Category ${form.youtubeCategoryId}`);
    o.value = form.youtubeCategoryId;
    c.append(o);
  }
  c.value = form.youtubeCategoryId;
  c.onchange = () => (form.youtubeCategoryId = c.value);
  s.append(field("Category", c));
  return s;
}

function sharedTitleSection() {
  const s = el("section", "set-section");
  s.append(el("h2", "", "Stream"));
  const both = ok(info.twitch) && ok(info.youtube) && !!info.youtube.videoId;
  const max = ok(info.twitch) ? TWITCH_MAX : YOUTUBE_MAX;
  if (sameTitle) {
    s.append(titleInput(() => form.title, (v) => (form.title = v), max, both ? "Title (Twitch and YouTube)" : "Title",
      () => (both && [...form.title].length > YOUTUBE_MAX ? ` · YouTube allows ${YOUTUBE_MAX}` : "")));
  }
  const cb = el("input");
  cb.type = "checkbox";
  cb.checked = sameTitle;
  cb.onchange = () => {
    sameTitle = cb.checked;
    localStorage.setItem("stream.sameTitle", sameTitle ? "1" : "0");
    if (sameTitle) form.title = form.twitchTitle || form.youtubeTitle || form.title;
    else {
      form.twitchTitle = form.title;
      form.youtubeTitle = form.title;
    }
    render();
  };
  const l = el("label", "check");
  l.append(cb, "Same title on both");
  s.append(l);
  return s;
}

// ---------------------------------------------------------------- presets

function currentPreset(name: string): Preset {
  return {
    name,
    title: sameTitle ? form.title : form.twitchTitle || form.youtubeTitle,
    twitchCategory: form.twitchCategory,
    twitchTags: form.twitchTags,
    youtubeDescription: form.youtubeDescription,
    youtubeCategoryId: form.youtubeCategoryId,
  };
}

function applyPreset(p: Preset) {
  form.title = form.twitchTitle = form.youtubeTitle = p.title;
  form.twitchCategory = p.twitchCategory;
  form.twitchTags = [...p.twitchTags];
  form.youtubeDescription = p.youtubeDescription;
  if (p.youtubeCategoryId) form.youtubeCategoryId = p.youtubeCategoryId;
  render();
  result([{ text: `Loaded "${p.name}". Press Update stream to send it.`, cls: "muted" }]);
}

function savePresets() {
  invoke("save_stream_presets", { presets }).catch((e) => result([{ text: String(e), cls: "error-text" }]));
}

function presetsSection() {
  const s = el("section", "set-section");
  s.append(el("h2", "", "Presets"));
  const row = el("div", "set-row");
  const sel = el("select");
  const none = el("option", "", presets.length ? "Choose a preset…" : "No presets yet");
  none.value = "";
  sel.append(none);
  presets.forEach((p, i) => {
    const o = el("option", "", p.name);
    o.value = String(i);
    sel.append(o);
  });
  sel.onchange = () => sel.value && applyPreset(presets[Number(sel.value)]);
  const saveB = el("button", "", "Save current as preset");
  saveB.onclick = () => {
    const name = window.prompt("Preset name", presets[Number(sel.value)]?.name ?? "")?.trim();
    if (!name) return;
    const i = presets.findIndex((p) => p.name.toLowerCase() === name.toLowerCase());
    if (i >= 0) presets[i] = currentPreset(name);
    else presets.push(currentPreset(name));
    savePresets();
    render();
  };
  const del = el("button", "danger", "Delete");
  del.disabled = true;
  sel.addEventListener("change", () => (del.disabled = !sel.value));
  del.onclick = () => {
    const p = presets[Number(sel.value)];
    if (!p || !window.confirm(`Delete the preset "${p.name}"?`)) return;
    presets = presets.filter((x) => x !== p);
    savePresets();
    render();
  };
  row.append(sel, saveB, del);
  s.append(row);
  return s;
}

// ---------------------------------------------------------------- sending

type Line = { text: string; cls: string };
function result(lines: Line[]) {
  resultEl.replaceChildren(...lines.map((l) => el("div", l.cls, l.text)));
}

async function update(btn: HTMLButtonElement) {
  const lines: Line[] = [];
  const twitchTitle = sameTitle ? form.title : form.twitchTitle;
  const youtubeTitle = sameTitle ? form.title : form.youtubeTitle;
  const t = ok(info.twitch) ? info.twitch : null;
  const y = ok(info.youtube) && info.youtube.videoId ? info.youtube : null;
  // Only send what changed: a YouTube update costs 50 of the day's 10,000 API units.
  const twitchChanged = !!t && (
    twitchTitle.trim() !== t.title || (form.twitchCategory?.id ?? "") !== (t.category?.id ?? "") ||
    form.twitchTags.join("\n") !== (t.tags ?? []).join("\n"));
  const youtubeChanged = !!y && (
    youtubeTitle.trim() !== (y.title ?? "") || form.youtubeDescription !== (y.description ?? "") || form.youtubeCategoryId !== (y.categoryId ?? ""));
  if (!twitchChanged && !youtubeChanged) return result([{ text: "Nothing to update: everything already matches.", cls: "muted" }]);
  btn.disabled = true;
  result([{ text: "Updating…", cls: "muted" }]);
  const jobs: Promise<void>[] = [];
  if (twitchChanged) {
    jobs.push(
      invoke("stream_set_twitch", { title: twitchTitle, categoryId: form.twitchCategory?.id ?? "", tags: form.twitchTags }).then(
        () => void lines.push({ text: "✓ Twitch updated", cls: "ok-text" }),
        (e) => void lines.push({ text: `Twitch: ${e}`, cls: "error-text" }),
      ),
    );
  }
  if (youtubeChanged && y) {
    jobs.push(
      invoke("stream_set_youtube", { videoId: y.videoId, title: youtubeTitle, description: form.youtubeDescription, categoryId: form.youtubeCategoryId }).then(
        () => void lines.push({ text: "✓ YouTube updated", cls: "ok-text" }),
        (e) => void lines.push({ text: `YouTube: ${e}`, cls: "error-text" }),
      ),
    );
  }
  await Promise.all(jobs);
  btn.disabled = false;
  // Show what the platforms have now (and keep the messages).
  const keep = [...lines].sort((a, b) => a.text.localeCompare(b.text));
  await load();
  result(keep);
}

// ---------------------------------------------------------------- page

function render() {
  const scroll = root.querySelector(".stream-body")?.scrollTop ?? 0;
  const body = el("div", "stream-body");
  const signedIn = !!info.twitch || !!info.youtube;
  body.append(viewersEl);
  renderViewers();
  if (signedIn) body.append(sharedTitleSection());
  body.append(twitchSection(), youtubeSection());
  if (signedIn) body.append(presetsSection());

  const foot = el("footer", "stream-foot");
  const btn = el("button", "primary", "Update stream");
  btn.onclick = () => update(btn);
  btn.disabled = !ok(info.twitch) && !(ok(info.youtube) && info.youtube.videoId);
  const revert = el("button", "", "Undo changes");
  revert.title = "Put back what's on Twitch and YouTube now";
  revert.onclick = () => (fillForm(), render(), result([]));
  foot.append(btn, revert, resultEl);

  root.replaceChildren(titleBar(), updateBar, body, foot);
  body.scrollTop = scroll;
}

let maximized = false;

/** The same black bar as the Chat+ screen, with this screen's buttons in it. */
function titleBar() {
  const bar = el("header", "titlebar");
  bar.setAttribute("data-tauri-drag-region", "");
  const refresh = iconBtn("refresh", "Refresh: load the title, category and viewers again", () => (result([]), load()), "tb-btn");
  const chat = iconBtn("chat", "Open Chat+", () => invoke("show_window", { kind: "main" }), "tb-btn");
  const gear = iconBtn("gear", "Settings (Ctrl+,)", () => openSettings(), "tb-btn");
  // OBS's dock has its own frame (and the Chat+ dock is beside it).
  if (obs) bar.append(tbBrand("Stream"), refresh, gear);
  else bar.append(tbBrand("Stream"), refresh, chat, gear, ...windowControls(maximized));
  return bar;
}

export async function startStream() {
  document.body.classList.add("stream-window");
  root = document.getElementById("app")!;
  viewersEl = el("div", "viewer-cards");
  resultEl = el("div", "stream-result");
  presets = await invoke<Preset[]>("stream_presets").catch(() => []);
  render();
  if (!obs) watchForUpdates();
  if (!obs) await onMaximizedChange((m) => ((maximized = m), root.firstElementChild?.replaceWith(titleBar())));
  document.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.key === ",") {
      e.preventDefault();
      openSettings();
    }
  });
  await load();
  window.setInterval(pollViewers, 60_000);
  await listen("accounts-changed", () => load());
}
