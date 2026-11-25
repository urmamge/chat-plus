import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

export default defineConfig(({ mode }) => ({
  clearScreen: false,
  server: { port: 1420, strictPort: true, watch: { ignored: ["**/src-tauri/**"] } },
  // Chat+ builds get an empty Stream screen module; only Stream Manager (`--mode stream`) has the real one.
  resolve: {
    alias: mode === "stream" ? [] : [{ find: /^\.\/stream$/, replacement: fileURLToPath(new URL("./src/stream-off.ts", import.meta.url)) }],
  },
  build: {
    target: "es2022",
    rollupOptions: { input: { main: "index.html", overlay: "overlay.html", obs: "obs.html" } },
  },
}));
