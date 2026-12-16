// "New version" bar for the main window and the Stream screen, and the install button that
// Settings → About shares with it. The work happens in update.rs.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { el } from "./render";
import { STREAM } from "./edition";
import { withDefaults } from "./types";

export interface UpdateInfo { version: string; canInstall: boolean }

export const APP_NAME = STREAM ? "Stream Manager" : "Chat+";
export const releasePage = (v: string) => `https://github.com/urmamge/chat-plus/releases/tag/v${v}`;

export const updateBar = el("div", "update-bar");
updateBar.hidden = true;

/** Checks once, a few seconds after start so it doesn't hold up the window opening. */
export function watchForUpdates() {
  setTimeout(async () => {
    const s = withDefaults(await invoke("get_settings"));
    if (!s.general.checkUpdates) return;
    const u = await invoke<UpdateInfo | null>("check_update").catch(() => null);
    if (u) fillBar(u);
  }, 5000);
}

function fillBar(u: UpdateInfo) {
  const err = el("span", "error-text");
  const close = el("button", "update-close", "×");
  close.title = "Hide for now";
  close.onclick = () => (updateBar.hidden = true);
  updateBar.replaceChildren(el("span", "", `${APP_NAME} ${u.version} is out.`), notesLink(u), updateButton(u, err), close, err);
  updateBar.hidden = false;
}

export function notesLink(u: UpdateInfo): HTMLElement {
  const b = el("button", "linkish", "What's new");
  b.onclick = () => invoke("open_link", { url: releasePage(u.version) });
  return b;
}

/** "Update and restart", or "Download" for the .deb, which can't update itself. */
export function updateButton(u: UpdateInfo, err: HTMLElement): HTMLButtonElement {
  const b = el("button", "primary", u.canInstall ? "Update and restart" : "Download");
  b.onclick = async () => {
    if (!u.canInstall) return invoke("open_link", { url: releasePage(u.version) });
    b.disabled = true;
    b.textContent = "Downloading…";
    err.textContent = "";
    const stop = await listen<number>("update-progress", (e) => (b.textContent = `Downloading… ${e.payload}%`));
    try {
      // Restarts into the new version when it works, so there's nothing to do after.
      await invoke("install_update");
    } catch (e) {
      b.disabled = false;
      b.textContent = "Try again";
      err.textContent = `Couldn't update: ${e}`;
    } finally {
      stop();
    }
  };
  return b;
}
