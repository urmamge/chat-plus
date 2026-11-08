// Runs the Tauri CLI with llvm-mingw on PATH (the gnullvm toolchain needs its windres for the app icon).
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";

const mingw = path.join(os.homedir(), "AppData/Local/llvm-mingw/llvm-mingw-20261104-ucrt-x86_64/bin");
const env = { ...process.env, PATH: `${mingw}${path.delimiter}${process.env.PATH}` };
const r = spawnSync("npx", ["tauri", ...process.argv.slice(2)], { stdio: "inherit", env, shell: true });
process.exit(r.status ?? 1);
