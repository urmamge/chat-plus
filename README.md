# Chat+

Twitch and YouTube chat in one window, with a built-in OBS overlay.

Chat+ is a desktop chat client for streamers. It works like Chatterino (tabs, splits, user cards, quick moderation) and adds:

- YouTube chat next to Twitch, read without an account and without using API quota.
- Combined feeds: one tab can merge your Twitch and YouTube chat into a single stream, with each message marked with its platform.
- An OBS overlay: add one URL as a Browser Source and your combined chat shows on stream. Background, font, size, icons, fading, filters and more are set in Settings → Overlay, with a live preview.

## Download

Get the latest version from the [Releases](https://github.com/urmamge/chat-plus/releases) page. Each release has both apps:

| | Chat+ | Stream Manager |
|---|---|---|
| Linux | `Chat+_…_amd64.AppImage` or `.deb` | `Stream.Manager_…_amd64.AppImage` or `.deb` |
| Windows | `Chat+_…_x64-setup.exe` | `Stream.Manager_…_x64-setup.exe` |
| OBS plugin (Linux) | `chat-plus-obs.so` | `stream-manager-obs.so` |

**Stream Manager** is Chat+ plus a Stream screen for your title, category and viewer counts (see [below](#stream-manager)). Install one or the other.

From 1.0.0 on, both apps update themselves. A bar at the top says when there's a new version, and Update installs it and restarts. The AppImage and the Windows installer can do this, but the `.deb` can't replace itself, so it gets a Download button that goes to the release instead. It can be turned off in Settings → About.

Windows may show a SmartScreen warning when you run the installer, as it doesn't have a paid code signing certificate: More info → Run anyway.

The OBS plugins are built on Arch Linux for OBS 33; on other distros or OBS versions they may not load, so build them yourself (see [OBS plugin](#obs-plugin-dock)). To install one, put it in `~/.config/obs-studio/plugins/chat-plus-obs/bin/64bit/` (or `stream-manager-obs/…`) and restart OBS. They need Qt WebEngine (`qt6-webengine` on Arch), which OBS doesn't install by itself, so if the dock doesn't show up in the Docks menu, install that first. The plugin starts the app from `~/.local/bin/chat-plus` (or `stream-manager`), or from `PATH`, which is where the `.deb` puts it; if you use the AppImage, save it as `~/.local/bin/chat-plus` (or `stream-manager`) and make it executable.

## Credits

Chat+ is inspired by [Chatterino](https://chatterino.com), the Twitch chat client it's modelled on. The tabs, splits, user cards and keyboard habits all come from there. Chat+ isn't affiliated with the Chatterino team.

Emotes come from [7TV](https://7tv.app), [BetterTTV](https://betterttv.com) and [FrankerFaceZ](https://www.frankerfacez.com). Twitch chat history on join comes from [recent-messages](https://recent-messages.robotty.de).

## Features

- Tabs and splits. Each chat is 340 px wide, like Twitch's own chat, and opening a split widens the window by one chat.
- Reading any Twitch or YouTube channel needs no sign-in. A YouTube channel is followed by its @handle, so Chat+ joins each new live stream by itself.
- Sending to Twitch and YouTube, or both at once from a combined tab with "Send to" chips. A reply only goes to the platform of the message you're replying to.
- Moderation:
  - Delete, timeout (1m/10m/1h/1d), ban, unban, mod and VIP from the user card or the right-click menu.
  - `/ban`, `/unban`, `/timeout`, `/mod`, `/unmod`, `/vip` and `/unvip` commands.
- Highlights for your name and custom words, plus first-time chatter highlights, ignored users and ignored phrases.
- 7TV, BTTV and FFZ emotes, Twitch badges (once signed in), YouTube member badges and custom emoji.
- Super Chats, bits, subs, memberships and raids shown as highlighted cards.
- Your Twitch activity feed in your own chat, for the stuff that never shows up there otherwise: follows (grouped when a few come in at once), channel point redemptions, emote unlocks, hype trains, shoutouts, charity donations and celebrations. Each can be turned off in Settings → General, and follows are off on the overlay unless you turn them on.
- Tab completion for names and `:emotes`, Up/Down message history, and Ctrl+F search per chat.
- "Show on stream": right-click a message to pin it big on the overlay.
- Chat logs saved per channel per day.

## Signing in (only needed to send, moderate or see your activity feed)

Logins are stored in Windows Credential Manager (or the Secret Service keyring on Linux: KWallet / GNOME Keyring), not in the settings file.

**Twitch:** release builds have a Twitch app built in, so just click Sign in. To use your own instead (or when building Chat+ yourself), register an app at [dev.twitch.tv/console/apps](https://dev.twitch.tv/console/apps):
- OAuth Redirect URL `http://localhost`
- Category Chat Bot
- Client Type **Public**

Paste the Client ID in Settings → Accounts and click Sign in.

**YouTube:** you use your own Google app, so your sends and stream updates come out of your own daily API quota rather than one shared by everyone. Set it up once in [Google Cloud Console](https://console.cloud.google.com/):
1. Create a project and enable **YouTube Data API v3**.
2. Configure the OAuth consent screen as External, and add your Google account as a test user.
3. Create an OAuth client ID of type **Desktop app**.

Paste the ID and secret in Settings → Accounts and click Sign in. Each sent message uses 50 of the 10,000 daily API units, so about 200 messages a day. Reading uses none.

## OBS overlay

Settings → Overlay → Copy URL (for example `http://127.0.0.1:8787/overlay/main-stream`). In OBS, add a Browser Source with that URL. You can have several overlay profiles, for example one per scene layout.

## Stream Manager

Stream Manager is Chat+ plus a **Stream screen**: your stream's title, Twitch category and tags, and YouTube title, description and category, changed together from one place, with presets and live viewer counts for both. It's built from this same code (`npm run tauri:stream build`), and the Chat+ screen in it is plain Chat+.

- Install one or the other, not both: they use the same overlay port and the same logins. On first start Stream Manager copies Chat+'s settings.
- It adds an entry for the Chat+ screen next to "Stream Manager" (the Stream screen): "Chat+ (Stream Manager)" in the Start menu, "Chat+" in the Linux app menu.
- Twitch needs one more permission (`channel:manage:broadcast`), so sign out of Twitch and in again once.
- YouTube: streams started with a stream key are edited through the live broadcast, or before going live the upcoming one. Reading uses 1–3 API units, each update 50.
- OBS plugin: `make EDITION=stream install` adds a "Chat+" dock and a "Stream" dock.

## Building

Needs Node and Rust.

- **Windows:** the `stable-x86_64-pc-windows-gnullvm` toolchain and [llvm-mingw](https://github.com/mstorsjo/llvm-mingw/releases) (the `ucrt-x86_64` zip, unpacked to `%LOCALAPPDATA%\llvm-mingw\` or pointed to with `LLVM_MINGW`). `npm run tauri` picks both up.
- **Linux:** the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/#linux) (WebKitGTK 4.1, etc.) plus libdbus for the keyring. On Arch/CachyOS: `sudo pacman -S --needed webkit2gtk-4.1 base-devel curl wget file openssl appmenu-gtk-module libappindicator-gtk3 librsvg dbus`. `scripts/install-linux.sh` builds and installs it to `~/.local` with a menu entry (`scripts/install-linux.sh stream` for Stream Manager).

```
npm install
npm run tauri dev     # run in development
npm run tauri build   # installers in src-tauri/target/release/bundle (nsis on Windows, appimage/deb on Linux)
```

`npm run tauri` goes through `scripts/tauri.mjs`, which puts llvm-mingw on PATH for the icon resource compiler. It also leaves out the update files (`.sig`) unless `TAURI_SIGNING_PRIVATE_KEY` is set, since only release builds are signed. Your own builds still check, and update to the next release like any other copy (turn it off in Settings → About if you don't want that).

## How it works

- `src-tauri/src/twitch.rs`: anonymous IRC for reading; Helix API and device-code login for sending and moderation.
- `src-tauri/src/youtube.rs`: reads chat through the endpoint youtube.com's own chat popout uses; sends and moderates through the Data API.
- `src-tauri/src/eventsub.rs`: the Twitch activity feed (follows, redemptions, hype trains and so on) over EventSub, for your own channel.
- `src-tauri/src/update.rs`: built-in updates. Each release has a `latest.json` per app, and the downloads are signed.
- `src-tauri/src/emotes.rs`: 7TV/BTTV/FFZ emotes and Twitch badges, and splitting text into emotes, mentions and links.
- `src-tauri/src/overlay.rs`: a local web server for the overlay page and a WebSocket that streams chat to it.
- `src/render.ts`: draws a chat message. The app and the overlay share it, so they look alike.
- `src/app.ts`, `src/settings.ts`, `src/overlay.ts`: the main window, the settings window and the overlay page.

## OBS plugin (dock)

`obs-plugin/` is an OBS plugin that adds a **Chat+** dock to the Docks menu. It starts Chat+ in the background (`chat-plus --obs`, no window) when OBS starts and closes it when OBS quits.

The dock shows Chat+'s own interface, served by the running Chat+ at `http://127.0.0.1:<overlay port>/obs`, in OBS's built-in browser like OBS's own Twitch/YouTube chat docks. When OBS runs natively on Wayland it turns its browser panels off, so the plugin uses Qt WebEngine there instead.

The page's Tauri calls go over the `/obs-ws` WebSocket (`src-tauri/src/obs.rs`, shim in `obs.html`), so tabs, settings and accounts are shared with the window. Settings and the chatter list open as Chat+ windows.

Build/install (Linux, needs OBS headers, Qt 6 and qt6-webengine): `cd obs-plugin && make install`, restart OBS.
`vendor/browser-panel.hpp` is from obs-browser (`panel/browser-panel.hpp`), matching OBS 33.

## License

[MIT](LICENSE). `obs-plugin/vendor/browser-panel.hpp` comes from [obs-browser](https://github.com/obsproject/obs-browser) and keeps its own license (GPL-2.0).
