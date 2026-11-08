import "./style.css";
import { startApp } from "./app";
import { startSettings } from "./settings";

const hash = location.hash.replace(/^#/, "");
if (hash.startsWith("settings")) startSettings(hash.split("/")[1] ?? "general");
else startApp();
