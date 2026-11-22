// Runs the Tauri CLI. On Windows it uses the gnullvm toolchain with llvm-mingw on PATH (its windres
// builds the app icon); elsewhere it just runs the normal toolchain.
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";

const env = { ...process.env };
if (process.platform === "win32") {
  const mingw = path.join(os.homedir(), "AppData/Local/llvm-mingw/llvm-mingw-20261104-ucrt-x86_64/bin");
  env.PATH = `${mingw}${path.delimiter}${process.env.PATH}`;
  env.RUSTUP_TOOLCHAIN ??= "stable-x86_64-pc-windows-gnullvm";
}
const r = spawnSync("npx", ["tauri", ...process.argv.slice(2)], { stdio: "inherit", env, shell: true });
process.exit(r.status ?? 1);
