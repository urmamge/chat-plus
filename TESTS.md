# Tests

Everything Chat+ and Stream Manager should do, written as things a user would try. They get run in
clean Linux and Windows VMs before a release, and a case gets added whenever a feature does.
Stream Manager is Chat+ plus the Stream screen, so every Chat+ case applies to it too. The
Stream Manager section only covers what it adds.

Ids don't change once they're added, so old test reports still line up.

## All cases

| Area | Case | What it checks | Linux | Windows |
|---|---|---|:-:|:-:|
| Starting up | [first-run-welcome](#first-run-welcome) | Opens to the welcome screen with nothing set up | ✓ | ✓ |
| | [single-instance](#single-instance) | Starting it again brings back the open window | ✓ | ✓ |
| | [always-on-top-pin](#always-on-top-pin) | Pin button keeps the window on top and is remembered | ✓ | ✓ |
| | [start-at-login](#start-at-login) | The autostart checkbox adds and removes the entry | ✓ | ✓ |
| | [window-fits-screen](#window-fits-screen) | On a short screen the window isn't taller than the space above the taskbar | ✓ | ✓ |
| Tabs and channels | [add-twitch-tab](#add-twitch-tab) | A Twitch channel joins and shows chat without signing in | ✓ | ✓ |
| | [add-youtube-tab](#add-youtube-tab) | A YouTube @handle joins its live stream | ✓ | ✓ |
| | [combined-tab](#combined-tab) | Twitch + YouTube in one feed, each message marked | ✓ | ✓ |
| | [side-by-side-tab](#side-by-side-tab) | "Side by side" opens one chat per channel and widens the window | ✓ | ✓ |
| | [open-split](#open-split) | Opening a chat beside the current one, and closing it | ✓ | ✓ |
| | [no-duplicate-history](#no-duplicate-history) | A newly joined busy channel doesn't show its latest messages twice | ✓ | ✓ |
| | [bad-channel-name](#bad-channel-name) | Rubbish in the channel box is refused | ✓ | ✓ |
| | [youtube-not-live](#youtube-not-live) | A YouTube channel that isn't live says so and waits | ✓ | ✓ |
| | [rename-close-tab](#rename-close-tab) | Rename in place, close by middle-click or the menu | ✓ | ✓ |
| | [tabs-persist](#tabs-persist) | Tabs and splits come back after a restart | ✓ | ✓ |
| | [keyboard-shortcuts](#keyboard-shortcuts) | Ctrl+T, Ctrl+W, Ctrl+Tab, Ctrl+F, Ctrl+, | ✓ | ✓ |
| | [status-bar](#status-bar) | Connection dots and overlay count | ✓ | ✓ |
| Chat | [search-chat](#search-chat) | Ctrl+F filters messages and names | ✓ | ✓ |
| | [send-not-signed-in](#send-not-signed-in) | Sending without an account explains what's needed | ✓ | ✓ |
| | [reply-not-signed-in](#reply-not-signed-in) | A reply without an account keeps the text | ✓ | ✓ |
| | [third-party-emotes](#third-party-emotes) | 7TV/BTTV/FFZ emotes show, and the setting turns them off | ✓ | ✓ |
| | [ignored-users](#ignored-users) | Ignored users and phrases are hidden | ✓ | ✓ |
| | [highlight-words](#highlight-words) | Custom highlight words light messages up | ✓ | ✓ |
| | [chat-logs](#chat-logs) | Logs written per channel per day, and turning them off stops it | ✓ | ✓ |
| | [chat-link-opens](#chat-link-opens) | A link in chat opens in the browser, not inside Chat+ | ✓ | ✓ |
| User cards | [usercard-opens](#usercard-opens) | Clicking a name opens their card window with their messages | ✓ | ✓ |
| | [usercard-same-person](#usercard-same-person) | Same person again brings the card forward, no second window | ✓ | ✓ |
| | [usercard-second-person](#usercard-second-person) | Someone else opens a second card | ✓ | ✓ |
| | [usercard-live](#usercard-live) | New messages from them show up in the open card | ✓ | ✓ |
| | [usercard-reply-mention](#usercard-reply-mention) | Reply / Mention fill the chat's input box | ✓ | ✓ |
| | [usercard-no-mod-buttons](#usercard-no-mod-buttons) | No mod buttons when not signed in | ✓ | ✓ |
| | [usercard-esc](#usercard-esc) | Esc closes the card | ✓ | ✓ |
| Chatter list | [chatters-replace](#chatters-replace) | The list replaces that chat, window size unchanged | ✓ | ✓ |
| | [chatters-close](#chatters-close) | × or Esc brings the chat back | ✓ | ✓ |
| | [chatters-beside](#chatters-beside) | "Show beside the chat" widens the window and is remembered | ✓ | ✓ |
| | [chatters-beside-close](#chatters-beside-close) | Closing the list in beside mode shrinks the window back | ✓ | ✓ |
| | [chatters-second-split](#chatters-second-split) | With two chats, only the second one is replaced | ✓ | ✓ |
| | [chatters-tab-switch](#chatters-tab-switch) | Switching tabs closes the list | ✓ | ✓ |
| | [chatters-not-signed-in](#chatters-not-signed-in) | Not signed in: shows who's chatted and says why | ✓ | ✓ |
| Settings | [settings-persist](#settings-persist) | General settings survive a restart | ✓ | ✓ |
| | [chat-width-setting](#chat-width-setting) | Chat width changes the window and each chat | ✓ | ✓ |
| | [settings-pages](#settings-pages) | Every settings page opens without errors | ✓ | ✓ |
| | [settings-above-pinned](#settings-above-pinned) | With the pin on, Settings opens above the chat | ✓ | ✓ |
| Accounts | [twitch-signin-starts](#twitch-signin-starts) | Sign in shows a device code and opens the browser | ✓ | ✓ |
| | [youtube-signin-no-client](#youtube-signin-no-client) | YouTube sign-in without a Google app explains what's missing | ✓ | ✓ |
| | [no-secrets-in-settings](#no-secrets-in-settings) | settings.json never holds tokens | ✓ | ✓ |
| Activity feed | [activity-settings](#activity-settings) | Each activity feed event has its own switch, and they're remembered | ✓ | ✓ |
| | [activity-overlay-follows](#activity-overlay-follows) | Follows start off on the overlay and the switch turns them on | ✓ | ✓ |
| Overlay | [overlay-url](#overlay-url) | Settings shows the URL and the page loads in a browser | ✓ | ✓ |
| | [overlay-preview](#overlay-preview) | Live preview follows the style options | ✓ | ✓ |
| | [overlay-profiles](#overlay-profiles) | New, rename and delete overlay profiles | ✓ | ✓ |
| | [overlay-shows-chat](#overlay-shows-chat) | Chat from the chosen tab reaches the overlay | ✓ | ✓ |
| | [overlay-hides-ignored](#overlay-hides-ignored) | Ignored users stay off the overlay | ✓ | ✓ |
| | [overlay-port-taken](#overlay-port-taken) | Port 8787 already in use is explained, not silent | ✓ | ✓ |
| | [show-on-stream](#show-on-stream) | Right-click → Show on stream pins it, Unpin clears it | ✓ | ✓ |
| | [overlay-other-sites](#overlay-other-sites) | Other websites can't connect to the overlay or the OBS dock | ✓ | ✓ |
| | [overlay-no-google-app](#overlay-no-google-app) | The overlay isn't sent the Google app's secret | ✓ | ✓ |
| | [dock-other-sites](#dock-other-sites) | A website can't open docked chats | ✓ | ✓ |
| | [obs-page-in-browser](#obs-page-in-browser) | The OBS dock's page works in a normal browser | ✓ | ✓ |
| Stream Manager | [sm-opens-stream-screen](#sm-opens-stream-screen) | Starts on the Stream screen, the chat button opens Chat+ | ✓ | ✓ |
| | [sm-chat-flag](#sm-chat-flag) | `--chat` (the Chat+ menu entry) opens the Chat+ screen | ✓ | ✓ |
| | [sm-not-signed-in](#sm-not-signed-in) | Stream screen without accounts says to sign in | ✓ | ✓ |
| | [sm-imports-chatplus](#sm-imports-chatplus) | First start copies Chat+'s settings | ✓ | ✓ |
| | [sm-window-remembered](#sm-window-remembered) | Stream screen reopens at the same size and place | ✓ | ✓ |
| | [sm-about-page](#sm-about-page) | Settings and About say Stream Manager, not Chat+ | ✓ | ✓ |
| | [sm-obs-stream-page](#sm-obs-stream-page) | `/obs#stream` in a browser shows the Stream screen | ✓ | ✓ |
| | [sm-start-menu-entries](#sm-start-menu-entries) | Installer adds "Stream Manager" and "Chat+ (Stream Manager)" entries | | ✓ |
| | [sm-start-menu-beside-chatplus](#sm-start-menu-beside-chatplus) | With Chat+ installed too, removing Stream Manager leaves Chat+'s entry | | ✓ |
| Updates | [update-bar](#update-bar) | A newer version shows a bar a few seconds after starting | ✓ | ✓ |
| | [update-installs](#update-installs) | Update and restart installs it and comes back on the new version | ✓ | ✓ |
| | [update-check-now](#update-check-now) | Settings → About → Check now, with and without a newer version | ✓ | ✓ |
| | [update-turned-off](#update-turned-off) | With checking turned off, no bar | ✓ | ✓ |
| | [update-bad-signature](#update-bad-signature) | An update that isn't signed with the release key is refused | ✓ | ✓ |
| | [update-stream-manager](#update-stream-manager) | Stream Manager's Stream screen gets the bar and updates too | ✓ | ✓ |
| Installing | [win-install-uninstall](#win-install-uninstall) | Installer, Start menu entry, uninstaller | | ✓ |
| Linux only | [linux-appimage-runs](#linux-appimage-runs) | AppImage starts on a plain Plasma desktop | ✓ | |
| | [linux-no-keyring](#linux-no-keyring) | No Secret Service running: says the login won't be kept | ✓ | |
| | [dock-only-exits](#dock-only-exits) | `--dock` with nothing connecting quits after 30 s | ✓ | |
| | [docked-chatters-replace](#docked-chatters-replace) | A chat docked to the media player always replaces with the list | ✓ | |
| OBS plugin (Linux) | [obs-dock-opens](#obs-dock-opens) | The Chat+ dock shows chat in OBS | ✓ | |
| | [obs-dock-usercard](#obs-dock-usercard) | Clicking a name in the dock opens the card window | ✓ | |
| | [obs-dock-split-width](#obs-dock-split-width) | A split widens the dock, closing it shrinks it back | ✓ | |
| | [obs-dock-chatters-width](#obs-dock-chatters-width) | Beside mode widens the dock, in place doesn't | ✓ | |
| | [obs-dock-width-remembered](#obs-dock-width-remembered) | Dock width survives an OBS restart | ✓ | |
| | [obs-dock-no-room](#obs-dock-no-room) | No room to widen: squeezes, never ends up smaller | ✓ | |
| | [obs-dock-narrow-dialog](#obs-dock-narrow-dialog) | The new tab dialog is usable in a narrow dock | ✓ | |
| OBS dock (Windows) | [obs-custom-dock-windows](#obs-custom-dock-windows) | A Custom Browser Dock on `/obs` shows chat | | ✓ |

## Test data

All fake or public, never a real account.

- **Channels:** any Twitch channel that's live with an active chat when the run starts (pick one
  from the Twitch front page). For YouTube, `@LofiGirl` is live around the clock. For
  [youtube-not-live](#youtube-not-live), any channel that isn't live, e.g. `@YouTube`.
- **Accounts:** none. Cases that need a signed-in account (sending, moderation, the full chatter
  list, Stream screen editing) aren't in this list until there's a throwaway test account.
  The activity feed lines themselves need the account that owns the channel, so what each line
  says is checked by `cargo test` in `src-tauri` instead.
- **Builds:** the Linux AppImages and the Windows installers from the pull request's Test build
  run (Actions → Test build → the run → Artifacts). They're built the same way as a release, so
  they catch things a local build doesn't.
- **Update server:** the update cases need a newer build to update to, so make two Test build
  runs, one at the version being tested and one with the version bumped (e.g. 1.0.0 and 1.0.1).
  Serve a `latest.json` pointing at the newer build's installers over https from the host
  (`https://10.0.2.2:8443/` from inside the VM), with a throwaway certificate authority that
  the VM trusts (`sudo trust anchor ca.crt` on Linux, `certutil -addstore -f Root ca.crt` on
  Windows). The Windows VM's clock starts at the snapshot's date, so either set it with
  `Set-Date` after a reset or make the certificate valid from a few weeks back. Start the app with `CHATPLUS_UPDATE_URL=https://10.0.2.2:8443/latest.json` so it
  checks there and not GitHub. On Linux, start it with `systemd-run --user --collect -p
  KillMode=process -- env CHATPLUS_UPDATE_URL=… <AppImage>` over SSH: `vm gui`'s default unit
  kills everything in it when the old copy exits, including the one it just relaunched. The `signature` in each entry is the matching `.sig` file from
  the Test build artifacts. Stream Manager needs its own `latest.json` pointing at its own
  installers. Test builds have their own signing key (`src-tauri/test-update.key`), so they only
  update to other Test builds.

Where the apps keep their files:

| | Linux | Windows |
|---|---|---|
| Chat+ settings | `~/.config/com.urmamge.chatplus/settings.json` | `%APPDATA%\com.urmamge.chatplus\settings.json` |
| Chat+ logs | `~/.local/share/com.urmamge.chatplus/logs/<channel>/<date>.log` | `%APPDATA%\com.urmamge.chatplus\logs\…` |
| Stream Manager | same, with `com.urmamge.streammanager` | same, with `com.urmamge.streammanager` |

Most outcomes can be checked in `settings.json` or the logs without needing a screenshot.

---

## Starting up

### first-run-welcome
**Steps:** no settings folder. Start the app.

**Expected:** "Welcome to Chat+" with an "Add your stream" button. No errors, no blank window.

### single-instance
**Steps:** with the app open, start it a second time.

**Expected:** no second window, the open one comes to the front (or unminimises).

### always-on-top-pin
**Steps:** click the pin in the title bar, open another window over it, restart.

**Expected:** Chat+ stays on top. `general.alwaysOnTop` is `true` in settings.json and the pin is
still on after the restart. Clicking it again turns it off.

### start-at-login
**Steps:** Settings → General → tick "Start Chat+ when you log in" / "when Windows starts", then
untick it.

**Expected:** ticked: `~/.config/autostart/` has an entry for the app (Windows: a value under
`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`). Unticked: it's gone. For Stream Manager
the entry starts it with `--chat`.

### window-fits-screen
**Steps:** a screen 800 px tall or less (the VMs are 1280x800). Start the app.

**Expected:** the whole window fits above the taskbar, so the message box and status bar can be
seen without maximising.

## Tabs and channels

### add-twitch-tab
**Steps:** Add your stream → Twitch → a live channel → Create tab.

**Expected:** the tab appears with a Twitch icon, recent history loads and new messages arrive.
Status bar shows Twitch with a green dot.

### add-youtube-tab
**Steps:** new tab → YouTube → `@LofiGirl` → Create tab.

**Expected:** "Joins each new live stream by itself" under the name in the dialog, and chat arrives
once the tab opens.

### combined-tab
**Steps:** new tab with a Twitch channel and `@LofiGirl`, "One combined feed".

**Expected:** one chat with both platforms' messages, each with its platform icon. Tab is called
"Combined" if no name was given.

### side-by-side-tab
**Steps:** same two channels, "Side by side".

**Expected:** two chats next to each other, and the window is one chat-width wider than with one.

### open-split
**Steps:** in a one-chat tab, open a chat beside it (split button), then close it (Ctrl+W or ×).

**Expected:** the window widens by one chat, then shrinks back.

### no-duplicate-history
**Steps:** with one chat open, open a busy Twitch channel that isn't joined yet beside it. Watch
the join, then search for a few names from the first screenful.

**Expected:** each message shows once, including the newest few, which arrive both in the recent
history and live.

### bad-channel-name
**Steps:** in the new tab dialog type something like `!!! ???` and press Add. Then press Create
tab with nothing added.

**Expected:** "That doesn't look like a channel name." then "Add a channel first." Nothing created.

### youtube-not-live
**Steps:** add a YouTube channel that isn't live.

**Expected:** the chat says it's waiting for a stream (status bar tooltip / chat notice), no
error loop, no crash.

### rename-close-tab
**Steps:** double-click a tab, type a new name, press Enter. Right-click → Rename on another, press
Esc. Right-click → Close tab on a third. Middle-click a fourth.

**Expected:** double-clicking turns the tab into a text box and Enter keeps the new name
(settings.json has it). Esc leaves the old name. The closed tabs are gone and their channels are
left.

### tabs-persist
**Steps:** two tabs, one with two side-by-side chats. Restart.

**Expected:** same tabs, same splits, same active tab.

### keyboard-shortcuts
**Steps:** Ctrl+T, Ctrl+W, Ctrl+Tab, Ctrl+F, Ctrl+, in turn.

**Expected:** new tab dialog, chat/tab closed, next tab, search box, settings window.

### status-bar
**Steps:** look at the status bar with a Twitch + YouTube tab open and nothing in OBS.

**Expected:** a dot per platform (green once connected) and "Overlay 0" with a grey dot. Opening
the overlay URL in a browser makes it "Overlay 1".

## Chat

### search-chat
**Steps:** Ctrl+F in a busy chat, type part of a name.

**Expected:** only matching messages show. Esc closes search and everything's back.

### send-not-signed-in
**Steps:** type a message and press Enter with no accounts signed in.

**Expected:** a clear message saying to sign in (not a silent failure), and the text stays in the box.

### reply-not-signed-in
**Steps:** not signed in. Reply to a message (from the user card or the right-click menu), type
something, press Enter.

**Expected:** the "Replying to" line and the same sign-in message as above both show, and the
text stays in the box.

### third-party-emotes
**Steps:** a channel that uses 7TV/BTTV emotes. Then untick "Show 7TV, BTTV and FFZ emotes".

**Expected:** emotes show as images. After unticking, new messages show them as text.

### ignored-users
**Steps:** add a chatter who talks a lot to "Ignored users", and a common word to "Hide messages
containing".

**Expected:** new messages from that user, or with that word, don't show.

### highlight-words
**Steps:** add a common word to "Also highlight these words".

**Expected:** messages with that word are highlighted.

### chat-logs
**Steps:** leave a channel open a minute with "Save chat logs" on. Then turn it off and wait.

**Expected:** `logs/<channel>/<today>.log` exists with `[HH:MM:SS] name: text` lines. After
turning it off, the file stops growing. History loaded on join isn't logged.

### chat-link-opens
**Steps:** click a link someone posted in chat. Then Settings → About → Support on Ko-fi.

**Expected:** both open in the normal browser. On Linux this is from the AppImage, so it also
checks the browser doesn't fail to start because of the AppImage's own libraries.

## User cards

### usercard-opens
**Steps:** click a name in chat.

**Expected:** their card opens as its own window beside the chat window, with their messages
(newest at the bottom, the clicked one highlighted).

### usercard-same-person
**Steps:** click the same person again.

**Expected:** the open card comes to the front, no second window.

### usercard-second-person
**Steps:** click someone else.

**Expected:** a second card window.

### usercard-live
**Steps:** keep a card open for someone who's chatting.

**Expected:** their new messages show up in the card. A message deleted by a mod gets struck
through.

### usercard-reply-mention
**Steps:** Reply, then Mention, from the card.

**Expected:** each fills the input box of the chat window the card was opened from.

### usercard-no-mod-buttons
**Steps:** open a card while not signed in.

**Expected:** no delete/timeout/ban buttons. (With a signed-in mod account, a timeout shows "Timed
out X for 10m" at the bottom of the card.)

### usercard-esc
**Steps:** focus a card, press Esc.

**Expected:** it closes.

## Chatter list

### chatters-replace
**Steps:** press the chatter list button on a chat.

**Expected:** the list replaces that chat, the window stays the same size, the button shows as on.

### chatters-close
**Steps:** press × in the list's header. Reopen it and press Esc in its search box.

**Expected:** the chat comes back each time.

### chatters-beside
**Steps:** toggle "Show beside the chat" in the list's header, then toggle it back. Restart and
open the list.

**Expected:** the chat comes back with the list beside it and the window widens, and toggling back
goes back to in place. `general.chattersBeside` in settings.json follows it, and the choice is
used after the restart.

### chatters-beside-close
**Steps:** in beside mode, close the list.

**Expected:** the window shrinks back.

### chatters-second-split
**Steps:** two chats side by side, open the list from the second.

**Expected:** only the second chat is replaced.

### chatters-tab-switch
**Steps:** with the list open, switch tabs.

**Expected:** the list closes.

### chatters-not-signed-in
**Steps:** open the list on a Twitch chat while not signed in. Then on a YouTube chat.

**Expected:** people who've chatted since Chat+ opened, with a note saying why it isn't the full
list. YouTube says it doesn't share who's watching.

## Settings

### settings-persist
**Steps:** change timestamps, text size and emotes in Settings → General, close the app, reopen.

**Expected:** same values in settings.json and in the Settings window.

### chat-width-setting
**Steps:** set "Width of each chat" to 500.

**Expected:** the window and each chat get wider, and a split adds 500 px.

### settings-pages
**Steps:** open each page: General, Accounts, Highlights & ignores, Overlay, About.

**Expected:** each one shows its options, nothing blank or broken. "Open logs folder" opens the
file manager (from the AppImage too, see [chat-link-opens](#chat-link-opens)).

### settings-above-pinned
**Steps:** turn the pin on, then open Settings (gear or Ctrl+,).

**Expected:** Settings opens in front of the chat window, not hidden behind it.

## Accounts

### twitch-signin-starts
**Steps:** Settings → Accounts → Twitch → Sign in. Don't finish it.

**Expected:** the browser opens Twitch's activation page and the window shows the code to enter.

### youtube-signin-no-client
**Steps:** Settings → Accounts → YouTube, with no client ID or secret filled in, press Sign in.

**Expected:** an error saying to fill in the Google app details, not a hang.

### no-secrets-in-settings
**Steps:** after starting a sign-in and filling in a dummy YouTube client secret, read settings.json.

**Expected:** no access or refresh tokens in it. (The YouTube client secret the user typed is
stored there, which is expected.)

## Activity feed

### activity-settings
**Steps:** Settings → General → Twitch activity feed. Untick "Follows" and "Hype trains", close
the app, reopen.

**Expected:** six switches, all on at first. After the restart those two are still off, and
settings.json has `"follow": false` and `"hypeTrain": false` under `activity`.

### activity-overlay-follows
**Steps:** Settings → Overlay, make a profile, look under Filters & events. Tick "Show follows
too".

**Expected:** it starts unticked (`"showFollows": false` in settings.json) and ticking it saves
`true`. The "highlighted cards" line above it mentions activity feed events.

## Overlay

### overlay-url
**Steps:** Settings → Overlay. Open the URL in a browser.

**Expected:** `http://127.0.0.1:8787/overlay/<profile>` shown with Copy URL. The page loads and
the status bar shows "Overlay 1".

### overlay-preview
**Steps:** change background, text size and alignment.

**Expected:** the live preview follows straight away.

### overlay-profiles
**Steps:** New ("Vertical"), Rename it, Delete it.

**Expected:** each shows in the profile list and settings.json `overlays`. Delete asks first and
is greyed out when there's only one profile.

### overlay-shows-chat
**Steps:** overlay profile pointing at a live tab, URL open in a browser.

**Expected:** new chat messages appear on the overlay page.

### overlay-hides-ignored
**Steps:** overlay open (or the live preview), then ignore someone who's chatting, from their user
card or Settings → Highlights & ignores.

**Expected:** their new messages stop showing on the overlay, same as in the chat.

### overlay-port-taken
**Steps:** something else listening on 127.0.0.1:8787 (e.g. `python -m http.server 8787 --bind
127.0.0.1`), then start the app and open Settings → Overlay.

**Expected:** an error saying the port is in use (and that Chat+ and Stream Manager share it),
no URL. The rest of the app still works.

### show-on-stream
**Steps:** right-click a message → Show on stream. Then Unpin in the status bar.

**Expected:** the status bar says "On stream · Unpin", the overlay shows the message pinned, and
Unpin clears both.

### overlay-other-sites
**Steps:** open the overlay URL in a browser (like [overlay-url](#overlay-url)). Then open any other
website in the same browser and, in its devtools console, run
`new WebSocket("ws://127.0.0.1:8787/ws")` and `new WebSocket("ws://127.0.0.1:8787/obs-ws")`. If the
browser asks about local network access, allow it.

Without a browser, curl can send the same request with any Origin, e.g.
`curl -si --max-time 2 -H "Connection: Upgrade" -H "Upgrade: websocket" -H "Sec-WebSocket-Version: 13" -H "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==" -H "Origin: https://example.com" http://127.0.0.1:8787/ws`
(`curl.exe` on Windows). Do it for `/obs-ws` too, and with a few different Origins.

Then add an iframe of `http://127.0.0.1:8787/obs` to the other website's page.

**Expected:** the overlay page connects as normal (status bar "Overlay 1"). Both WebSockets from the
other website fail with a 403 and the overlay count doesn't go up. With curl, any other Origin
(`https://example.com`, `null`, a different port) gets `403 Forbidden`. Chat+'s own
(`http://127.0.0.1:8787` or `http://localhost:8787`) and no Origin at all get
`101 Switching Protocols`. The iframe stays empty, but the overlay's preview in Settings still works.

### overlay-no-google-app
**Steps:** put a made-up Client ID and Client secret in Settings → Accounts, then open the overlay
URL in a browser and look at the `/ws` connection's messages in its devtools (Network). Change any
setting while it's open.

**Expected:** neither settings message has `accounts` or the made-up secret in it, and the overlay
still follows the change.

### dock-other-sites
**Steps:** with Chat+ open, get the port from the `dock-port` file in its local data folder and run
`curl --max-time 3 -d '{"op":"open","id":"1","channel":"twitch:twitch","rect":[0,0,400,600]}' http://127.0.0.1:<port>/`,
which is what a website could send. Then dock a chat from the media player.

**Expected:** curl says the server closed the connection and no chat opens. The media player's chat
docks as normal.

### obs-page-in-browser
**Steps:** with a live tab in Chat+, go to `http://127.0.0.1:8787/obs` in a browser, then
`http://localhost:8787/obs`.

**Expected:** both show Chat+ itself, with the same tabs and buttons as the window, and chat
coming in live. It's the page the OBS dock loads, so this checks it without OBS.

## Stream Manager

### sm-opens-stream-screen
**Steps:** start Stream Manager normally. Press the chat button in its title bar.

**Expected:** the Stream screen opens first, and the chat button opens the Chat+ screen.

### sm-chat-flag
**Steps:** start `stream-manager --chat` (on Windows, the "Chat+ (Stream Manager)" Start menu entry).

**Expected:** the Chat+ screen opens, not the Stream screen.

### sm-not-signed-in
**Steps:** open the Stream screen with no accounts.

**Expected:** "Not signed in to Twitch." / "Not signed in to YouTube." with Sign in buttons, and
"Sign in to Twitch or YouTube to see viewer counts." No errors.

### sm-imports-chatplus
**Steps:** Chat+ settings.json in place (a tab or two), no Stream Manager settings. Start Stream
Manager.

**Expected:** Stream Manager's settings.json is a copy of Chat+'s and the same tabs show. A
second start doesn't copy over it again.

### sm-window-remembered
**Steps:** resize and move the Stream screen, close, reopen.

**Expected:** same size and place.

### sm-about-page
**Steps:** Settings → About in Stream Manager.

**Expected:** "About Stream Manager" heading, "Stream Manager 0.x.x" and "Support Stream
Manager". The window's title is "Stream Manager Settings".

### sm-obs-stream-page
**Steps:** open `http://127.0.0.1:8787/obs#stream` in a browser.

**Expected:** the Stream screen, the same as in Stream Manager's window. With no accounts it shows
the sign-in prompts from [sm-not-signed-in](#sm-not-signed-in).

### sm-start-menu-entries
**Steps:** install Stream Manager on Windows, search the Start menu.

**Expected:** "Stream Manager" and "Chat+ (Stream Manager)" entries. The second opens the Chat+
screen. After uninstalling, both are gone.

### sm-start-menu-beside-chatplus
**Steps:** install Chat+, then Stream Manager. Uninstall Stream Manager.

**Expected:** while both are installed, "Chat+" opens Chat+ and "Chat+ (Stream Manager)" opens
Stream Manager's Chat+ screen. After uninstalling Stream Manager, Chat+'s own "Chat+" entry is
still there and works.

## Updates

All of these use the update server from [Test data](#test-data).

### update-bar
**Steps:** start the older build with the update server offering the newer one. Wait 10 s.

**Expected:** a bar under the title bar saying "Chat+ 1.0.1 is out." with What's new, Update and
restart, and ×. × hides it. What's new opens the release page in the browser.

### update-installs
**Steps:** from the bar, press Update and restart.

**Expected:** the button counts up while it downloads, then the app closes and comes back by
itself (on Windows the installer's progress window shows briefly). Settings → About now says
1.0.1. Tabs and settings are all still there.

### update-check-now
**Steps:** Settings → About → Check now. Then do it again with the server's `latest.json`
saying the version that's installed.

**Expected:** first time, "Chat+ 1.0.1 is out." with the same buttons as the bar. Second time,
"You're on the latest version."

### update-turned-off
**Steps:** untick "Check for updates when it starts" in Settings → About, restart with the
server still offering the newer version.

**Expected:** no bar, even after a minute. Check now still works.

### update-bad-signature
**Steps:** change one character of the `signature` in the server's `latest.json` and press
Update and restart.

**Expected:** "Couldn't update:" with a signature error under the bar, the button says Try
again, and the app keeps running on the old version.

### update-stream-manager
**Steps:** the same as [update-bar](#update-bar) and [update-installs](#update-installs) with
Stream Manager's older build.

**Expected:** the bar shows on the Stream screen and says "Stream Manager 1.0.1 is out.", and
updating brings Stream Manager back on the new version (not Chat+).

## Installing

### win-install-uninstall
**Steps:** run the Chat+ setup exe, start it from the Start menu, then uninstall from Settings →
Apps.

**Expected:** installs without needing anything else (WebView2 is already on Windows 11), opens,
and uninstalls cleanly. The Start menu entry goes too.

## Linux only

### linux-appimage-runs
**Steps:** fresh Plasma (Wayland) session, run the AppImage.

**Expected:** opens and shows the welcome screen (it runs under XWayland on purpose).

### linux-no-keyring
Needs a test account, because the login is only saved once signing in finishes.

**Steps:** no Secret Service provider running (stop KWallet / ksecretd, or mask
`org.freedesktop.secrets`). Sign in to Twitch and finish it. Restart the app.

**Expected:** the sign-in works for now, and Settings → Accounts warns that the login couldn't be
saved to the keyring and only lasts until Chat+ closes. After the restart it's signed out, with
no crash.

### dock-only-exits
**Steps:** run the app with `--dock` and don't connect anything.

**Expected:** no window, and the process quits by itself after about 30 seconds.

### docked-chatters-replace
Needs the media player, which isn't public, so it's run on the real PC rather than in the VM.

**Steps:** open the chatter list in a chat docked beside the media player, with "Show beside the
chat" on.

**Expected:** the list replaces the chat anyway.

## OBS plugin (Linux)

Needs OBS and `qt6-webengine` installed in the VM (OBS doesn't pull it in, and the plugin won't
load without it), and the plugin built for the same OBS version (`cd obs-plugin && make install`,
or `make EDITION=stream install`). The app goes in
`~/.local/bin/chat-plus` (or `stream-manager`).

### obs-dock-opens
**Steps:** start OBS, Docks → Chat+.

**Expected:** the dock shows Chat+ with the same tabs as the window.

### obs-dock-usercard
**Steps:** click a name in the dock.

**Expected:** the same card window as in the app (not a popup inside the dock), with messages.

### obs-dock-split-width
**Steps:** open a chat beside the current one, floating and docked. Close it.

**Expected:** the dock widens, then shrinks back.

### obs-dock-chatters-width
**Steps:** chatter list in beside mode, then in place.

**Expected:** beside widens the dock and closing it shrinks it. In place doesn't change the size.

### obs-dock-width-remembered
**Steps:** drag the dock wider, restart OBS.

**Expected:** it comes back at that width.

### obs-dock-no-room
**Steps:** dock the Chat+ dock where OBS has no room to widen it, open a split, close it.

**Expected:** it squeezes what it can, and closing the split doesn't leave the dock smaller than
before.

### obs-dock-narrow-dialog
**Steps:** make the dock about 200 px wide and open the new tab dialog.

**Expected:** the channel box gets its own line, and the platform picker, Add and the buttons
underneath can all be read and clicked.

## OBS dock (Windows)

The plugin is Linux only. On Windows, OBS's Custom Browser Docks can load the same page instead.
OBS might not even start in the Windows VM (no graphics card), so this one's run on the real PC.

### obs-custom-dock-windows
**Steps:** start Chat+. In OBS, Docks → Custom Browser Docks, add one with the URL
`http://127.0.0.1:8787/obs` and press Apply. For Stream Manager, add another with `/obs#stream`.

**Expected:** the dock shows Chat+ with the same tabs as the window and chat coming in live.
Clicking a name opens the card window, like in [obs-dock-usercard](#obs-dock-usercard). The
`/obs#stream` dock shows the Stream screen.
