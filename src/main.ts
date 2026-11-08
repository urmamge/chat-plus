import "./style.css";
import { startApp } from "./app";
import { startSettings } from "./settings";
import { startChatters } from "./chatters";

const hash = location.hash.replace(/^#/, "");
if (hash.startsWith("settings")) startSettings(hash.split("/")[1] ?? "general");
else if (hash.startsWith("chatters/")) startChatters(hash.slice("chatters/".length));
else if (hash.startsWith("dock/")) startApp(decodeURIComponent(hash.slice("dock/".length)));
else startApp();
