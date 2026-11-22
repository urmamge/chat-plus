#!/usr/bin/env bash
# Builds Chat+ and installs it for the current user: binary in ~/.local/bin, menu entry + icon in ~/.local/share.
set -euo pipefail
cd "$(dirname "$0")/.."
npm install
npm run tauri build -- --no-bundle
install -Dm755 src-tauri/target/release/chat-plus "$HOME/.local/bin/chat-plus"
install -Dm644 src-tauri/icons/128x128.png "$HOME/.local/share/icons/hicolor/128x128/apps/chat-plus.png"
install -Dm644 /dev/stdin "$HOME/.local/share/applications/chat-plus.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Chat+
Comment=Twitch + YouTube stream chat
Exec=$HOME/.local/bin/chat-plus
Icon=chat-plus
Categories=Network;Chat;
StartupWMClass=Chat-plus
DESKTOP
update-desktop-database "$HOME/.local/share/applications" 2>/dev/null || true
echo "Installed: $HOME/.local/bin/chat-plus (Chat+ is in the app menu)"
