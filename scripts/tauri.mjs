// Runs the Tauri CLI. On Windows it uses the gnullvm toolchain with llvm-mingw on PATH (its windres
// builds the app icon); elsewhere it just runs the normal toolchain.
//
// `--stream` builds Stream Manager instead of Chat+: `npm run tauri:stream build` (or dev).
import { spawnSync } from "node:child_process";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const env = { ...process.env };
if (process.platform === "win32") {
  // llvm-mingw's folder: $LLVM_MINGW, or where its portable zip was unpacked in AppData.
  const root = (process.env.LLVM_MINGW ?? path.join(os.homedir(), "AppData/Local/llvm-mingw/llvm-mingw-20261104-ucrt-x86_64")).replace(/\\/g, "/");
  const bin = `${root}/bin`;
  const clang = `${bin}/x86_64-w64-mingw32-clang`;
  env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  env.RUSTUP_TOOLCHAIN ??= "stable-x86_64-pc-windows-gnullvm";
  // Link statically with llvm-mingw, so neither Visual Studio nor an admin install is needed.
  env.CARGO_TARGET_X86_64_PC_WINDOWS_GNULLVM_LINKER ??= `${clang}.exe`;
  env.CARGO_TARGET_X86_64_PC_WINDOWS_GNULLVM_RUSTFLAGS ??= `-C target-feature=+crt-static -C link-arg=-static -L native=${root}/x86_64-w64-mingw32/lib`;
  env.CC_x86_64_pc_windows_gnullvm ??= `${clang}.exe`;
  env.CXX_x86_64_pc_windows_gnullvm ??= `${clang}++.exe`;
  env.AR_x86_64_pc_windows_gnullvm ??= `${bin}/llvm-ar.exe`;
  env.WINDRES ??= `${bin}/x86_64-w64-mingw32-windres.exe`;
}
const confDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../src-tauri");
let args = process.argv.slice(2);
if (args.includes("--stream")) {
  args = args.filter((a) => a !== "--stream");
  args.push("--features", "stream", "--config", path.join(confDir, "tauri.stream.conf.json"));
}
// The update files need signing with the release key, which only CI has. Without it, build
// the installers on their own rather than failing at the end.
if (args[0] === "build" && !process.env.TAURI_SIGNING_PRIVATE_KEY) {
  args.push("--config", path.join(confDir, "tauri.unsigned.conf.json"));
}
const r = spawnSync("npx", ["tauri", ...args], { stdio: "inherit", env, shell: true });
process.exit(r.status ?? 1);
