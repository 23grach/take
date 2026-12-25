# Mobile

The pipeline in [SKILL.md](../SKILL.md) still applies.

## Phone

| The user asks | Do |
|---|---|
| "on a phone", "mobile version" | `target.device` → `"phone"` and no `viewport`: the iPhone layout in an iPhone in the middle of a 2560×1440 video, or the take's `resolution`. Phones have no hover, so tap instead (a tap is a `click` step) or drop `hover` steps; probe again after switching: the layout changes. |
| "just the page", "no phone", "plain", "vertical video" | Also `theme` → `"plain"`: the page fills a 1206×2622 video (the iPhone screen), with no phone, status bar or Safari bar. It takes the shape of the take's `resolution` (402×715 for `[1080, 1920]`); in a shape no phone has, like a square, it stays whole in the middle, with white, or black in dark mode, beside it. Probe again after switching: the page changes height. |
| "for Reels", "for TikTok", "for Shorts" | `resolution` → `[1080, 1920]`. With "on a phone" too, keep the iPhone; `"plain"` only when the user asks for just the page. These apps lay their own caption and buttons over the picture, about the top seventh and the bottom third: have what matters, and the closing picture above all, between them, and say so to the user if it can't be. |
| "no keyboard", "text just appears" | `target.keyboard` → `false`. The keyboard shows by default. |
| "no finger", "no cursor" | `"cursor": false`. Taps and scrolls stay; the finger isn't drawn. |

## Gestures

| The user says | Step |
|---|---|
| swipe the cards, the next photo | `scroll` with `"by": [300, 0]`: the row under it moves and snaps |
| swipe a message to delete it | `drag` from its text to a point about 200 px to the left, at the same height, then `click` "Delete" |
| pull to refresh | `drag` from the heading at the top to a point about 250 px lower |
| pull the sheet up, close it | `drag` from its handle to a point `[x, y]` where it should end |
| press and hold | `click` with `"hold": 800` |

Points come from the rehearsal's pictures.

## What the phone shows

The phone is drawn to match iOS 27 Safari with its bar at the bottom, so the video behaves the way the site does on an iPhone:

- Safari's bar shows the domain without "www.", "m." or a port. For a local app with no `target.address` that is `localhost` or `127.0.0.1`, so always set the product's domain. A long domain is drawn smaller and then loses its start. A public `http` site gets a grey "Not Secure".
- The back button is dim until a filmed step opens another page.
- The bar folds into a small pill as the page scrolls down. A short scroll back up keeps it folded: it opens again after about 70 pt up or when a new page loads. At the end of the page it stays small. To show the full bar again mid-page, scroll up at least 100 px.
- The page is laid out 402 pt wide in Safari's window, 714 pt tall with the bar open. Full-screen menus, sheets, bottom bars and toasts end above Safari's bar and move down with it as it folds, to 754 pt. `height: 100%` on the page and queries about the window's height keep the open size, as in Safari. The page also colours the strips behind the clock and under Safari's bar, by Safari's own rule: a bar pinned to that edge, else a menu, dim or dialog over it. The strips change when a menu has arrived and clear when it's gone.
- The site is told it runs in Safari on an iPhone, so its iPhone styles and hints apply. On a Mac, Apple's font names give Apple's fonts.
- Tapping a text field brings up Safari's keyboard with ↑, ↓ and ✓ above it, in the site's language if that is German, French, Spanish or Russian, else in English; typed Russian text always gets Russian keys. The site's language is the one its page declares, or the take's `target.locale`. The page moves up so the field sits above the keyboard, and a pinned header goes up with it until the keyboard is gone. A list with its own scroll doesn't move: to reach a field further down in it, swipe the list first (`scroll` with `by`).
- The field chooses the keyboard and its return key, as in Safari: email, web address, phone, numbers, search, password. A sign-in form also gets Safari's "Passwords" row above the keys, and a field about a person (name, email, phone, address) gets AutoFill Contact. If a field shows plain letters where the user expects digits, the site doesn't ask for them (`inputmode`, `type`).
- The keyboard stays down for read-only fields, `inputmode="none"`, date and time fields, and a field the page focuses by itself. Typing there stops the probe with the reason: tap the field first, or tap the page's own keys.
- `press` takes only keys an iPhone has: a character, `Enter`, `Backspace`, `Space`. Instead of `Escape` tap the close button or the page beside it, instead of `Tab` tap the next field. To replace text, `press` `Backspace` with `"times"`, once for each character, then `type` without a target.
- A focused field gets Safari's blue ring, unless the site draws its own, and Safari's blue caret, unless the site colours it.
- The glass and the keyboard are light, or dark with `target.appearance` set to `"dark"`.

The storyboard shows the same phone, bar and keyboard as the video. In the video's report, `strips` and `clock` compare the drawn phone with what the page gave it.

## Not part of the page

A tap that opens the phone's own list of choices, date or time picker, file or print window or a second window stops the take: the message names the element and what to do instead. Usually that is opening the page with the choice already made. A menu or calendar the site draws itself films as usual.

## Typing speed

"type slower" / "faster": `cps` on the type step. On a phone: 5 slow, 7 normal (the default), 11 fast.

## Not supported yet

Selecting text (`select`); suggested words above the keys (the keyboard looks as it does with predictive text turned off); Apple's date and time pickers; multi-finger gestures; landscape; Safari's bar at the top. The page is drawn by Chrome's engine, so native form controls (selects, date pickers, checkboxes) look like Chrome's, not Safari's; their pop-ups can't be filmed. Safari's scroll bar, its loading states and the grey flash on a tapped link, button or field aren't drawn. Apple Pay isn't offered to the site. Keyboards other than English, German, French, Spanish and Russian.
