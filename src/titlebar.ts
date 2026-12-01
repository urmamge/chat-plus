// The black title bar both Chat+ windows share (the windows have no system frame): logo and
// name on the left (drag to move), the window's own buttons, then minimise, maximise and close.

import { getCurrentWindow } from "@tauri-apps/api/window";
import { el } from "./render";

export const ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  modes: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20c0-3-1.7-5.2-4.3-5.8"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  pin: '<path d="M9 4h6l-1 5 3 3v2H7v-2l3-3-1-5z"/><path d="M12 14v6"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
  min: '<path d="M5 12h14"/>',
  max: '<rect x="5" y="5" width="14" height="14" rx="1"/>',
  stream: '<circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.6 5.6a9 9 0 0 0 0 12.8M18.4 5.6a9 9 0 0 1 0 12.8"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  chat: '<path d="M20 15a2 2 0 0 1-2 2H8l-4 4V5a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2z"/>',
  columns: '<rect x="3" y="4" width="18" height="16" rx="1"/><path d="M14 4v16"/>',
  restore: '<rect x="4" y="8" width="12" height="12" rx="1"/><path d="M8 8V5a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-3"/>',
};

export function iconBtn(icon: keyof typeof ICONS, label: string, onclick: () => void, cls = "icon-btn") {
  const b = el("button", cls);
  b.innerHTML = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[icon]}</svg>`;
  b.title = label;
  b.setAttribute("aria-label", label.replace(/ \(.*\)$/, ""));
  b.onclick = onclick;
  return b;
}

/** Logo and name; dragging it moves the window. */
export function tbBrand(name: string) {
  const brand = el("div", "tb-brand");
  brand.setAttribute("data-tauri-drag-region", "");
  const logo = el("img", "tb-logo");
  logo.src = "/icon.svg";
  logo.alt = "";
  logo.setAttribute("data-tauri-drag-region", "");
  const label = el("span", "", name);
  label.setAttribute("data-tauri-drag-region", "");
  brand.append(logo, label);
  return brand;
}

/** Minimise, maximise/restore and close for the current window. */
export function windowControls(maximized: boolean) {
  const w = getCurrentWindow();
  return [
    iconBtn("min", "Minimise", () => w.minimize(), "tb-btn"),
    iconBtn(maximized ? "restore" : "max", maximized ? "Restore" : "Maximise", () => w.toggleMaximize(), "tb-btn"),
    iconBtn("close", "Close", () => w.close(), "tb-btn tb-close"),
  ];
}

/** Calls `redraw` whenever the window is maximised or restored (the maximise button changes). */
export async function onMaximizedChange(redraw: (maximized: boolean) => void) {
  const w = getCurrentWindow();
  let maximized = await w.isMaximized();
  redraw(maximized);
  await w.onResized(async () => {
    const m = await w.isMaximized();
    if (m !== maximized) redraw((maximized = m));
  });
}
