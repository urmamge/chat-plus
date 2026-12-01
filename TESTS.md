# Tests

User-facing checks for Chat+ / Stream Manager. Grows as features get added.

## User cards

- Click a name in chat: the card opens as its own window beside the chat window, showing their messages (newest at the bottom, the clicked one highlighted).
- Click the same person again: their open card comes to the front (no second window).
- Click someone else: a second card window opens.
- New messages from that person show up in the open card live; a deleted message gets struck through.
- Reply / Mention in the card fill in the chat's input box (in the window the card was opened from).
- Mod buttons only show when signed in to that platform; a timeout shows "Timed out X for 10m" at the bottom of the card.
- Esc closes the card.
- In the OBS dock: clicking a name opens the same card window (not a popup inside the dock), with messages.

## Chatter list

- Chatter list button: the list replaces that chat (window size unchanged); the button shows as on.
- Click the button again (or × / Esc in its search box): the chat comes back.
- "Show beside the chat" toggle in the list's header: the chat comes back with the list beside it and the window widens; toggling again goes back to in place. The choice is remembered next time.
- Beside mode, closing the list shrinks the window back.
- With two chats side by side, opening the list from the second chat replaces only the second one.
- Switching tabs closes the list.
- Docked (media player) chat: the list always replaces the chat.

## OBS dock sizing (plugin)

- Opening a chat beside the current one widens the dock (floating and docked); closing it shrinks it back.
- Chatter list in beside mode widens the dock; closing it shrinks it. In place: no size change.
- Drag the dock wider, restart OBS: it comes back at that width.
- Wrong setup: OBS with no room to widen a docked dock — it squeezes what it can, and closing the split doesn't leave the dock smaller than before.
