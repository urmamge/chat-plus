import "./style.css";
import { startApp } from "./app";
import { startSettings } from "./settings";
import { startUserCard } from "./usercard";
import { STREAM } from "./edition";
import { invoke } from "@tauri-apps/api/core";

// Chat links open in the browser, through Chat+ rather than straight from the page (see
// open_external in lib.rs for why).
window.addEventListener("click", (e) => {
  const a = (e.target as Element).closest<HTMLAnchorElement>("a[href]");
  if (e.defaultPrevented || !a || !/^https?:/.test(a.href)) return;
  e.preventDefault();
  invoke("open_link", { url: a.href });
});

const hash = location.hash.replace(/^#/, "");
if (hash.startsWith("settings")) startSettings(hash.split("/")[1] ?? "general");
else if (hash.startsWith("usercard/")) startUserCard(hash.slice("usercard/".length));
else if (hash.startsWith("dock/")) startApp(decodeURIComponent(hash.slice("dock/".length)));
else if (STREAM && hash === "stream") import("./stream").then((m) => m.startStream());
else startApp();
