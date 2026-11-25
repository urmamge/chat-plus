import "./style.css";
import { startApp } from "./app";
import { startSettings } from "./settings";
import { startChatters } from "./chatters";
import { STREAM } from "./edition";

const hash = location.hash.replace(/^#/, "");
if (hash.startsWith("settings")) startSettings(hash.split("/")[1] ?? "general");
else if (hash.startsWith("chatters/")) startChatters(hash.slice("chatters/".length));
else if (hash.startsWith("dock/")) startApp(decodeURIComponent(hash.slice("dock/".length)));
else if (STREAM && hash === "stream") import("./stream").then((m) => m.startStream());
else startApp();
