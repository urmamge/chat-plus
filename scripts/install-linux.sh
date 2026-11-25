#!/usr/bin/env bash
# Builds Chat+ and installs it for the current user: binary in ~/.local/bin, menu entry + icon in ~/.local/share.
#   scripts/install-linux.sh           Chat+
#   scripts/install-linux.sh stream    Stream Manager (Chat+ plus the Stream screen). Its menu has
#                                      a "Stream Manager" entry and a "Chat+" entry (the Chat+ screen).
set -euo pipefail
cd "$(dirname "$0")/.."
edition="${1:-chat}"
apps="$HOME/.local/share/applications"
npm install
install -Dm644 src-tauri/icons/128x128.png "$HOME/.local/share/icons/hicolor/128x128/apps/chat-plus.png"

if [ "$edition" = stream ]; then
  npm run tauri:stream build -- --no-bundle
  install -Dm755 src-tauri/target/release/stream-manager "$HOME/.local/bin/stream-manager"
  install -Dm644 /dev/stdin "$apps/stream-manager.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Stream Manager
GenericName=Stream title, category and viewers
Comment=Twitch + YouTube stream info and chat (Chat+)
Keywords=Chat+;chat;twitch;youtube;stream;title;viewers;
Exec=$HOME/.local/bin/stream-manager
Icon=chat-plus
Categories=Network;Chat;
StartupWMClass=Stream-manager
DESKTOP
  install -Dm644 /dev/stdin "$apps/stream-manager-chat.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Chat+
Comment=Twitch + YouTube stream chat (in Stream Manager)
Keywords=chat;twitch;youtube;stream manager;
Exec=$HOME/.local/bin/stream-manager --chat
Icon=chat-plus
Categories=Network;Chat;
StartupWMClass=Stream-manager
DESKTOP
  update-desktop-database "$apps" 2>/dev/null || true
  echo "Installed: $HOME/.local/bin/stream-manager (Stream Manager and Chat+ are in the app menu)"
  exit 0
fi

npm run tauri build -- --no-bundle
install -Dm755 src-tauri/target/release/chat-plus "$HOME/.local/bin/chat-plus"
install -Dm644 /dev/stdin "$apps/chat-plus.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Chat+
Comment=Twitch + YouTube stream chat
Exec=$HOME/.local/bin/chat-plus
Icon=chat-plus
Categories=Network;Chat;
StartupWMClass=Chat-plus
DESKTOP
update-desktop-database "$apps" 2>/dev/null || true
echo "Installed: $HOME/.local/bin/chat-plus (Chat+ is in the app menu)"
