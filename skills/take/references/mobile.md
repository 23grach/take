# Mobile

The pipeline in [SKILL.md](../SKILL.md) still applies.

## Phone

| The user asks | Do |
|---|---|
| "on a phone", "mobile version" | `target.device` → `"phone"` and no `viewport`: the iPhone layout in an iPhone on the same 2560×1440 video. Phones have no hover, so tap instead or drop `hover` steps; probe again (the layout changes), then run. |
| "just the page", "no phone", "plain", "vertical video" | Also `theme` → `"plain"`: the page fills a 1206×2622 video (the iPhone screen), with no phone, status bar or Safari bar. Probe again (the page is taller), then run. |
| "no keyboard", "text just appears" | `target.keyboard` → `false`. The keyboard shows by default. |
| "no finger", "no cursor" | `"cursor": false`, then `take run`. Taps and scrolls stay; the finger isn't drawn. |

## What the phone shows

The phone is drawn to match iOS 27 Safari with its bar at the bottom, so the video behaves the way the site does on an iPhone:

- Safari's bar shows the domain without "www." and folds into a small pill as the page scrolls down. A short scroll back up keeps it folded: it opens again after about 70 pt up, or at the end of the page. To show the full bar again mid-page, scroll up at least 100 px.
- The page sees Safari's window (714 pt with the bar open, 754 folded), so bottom bars, toasts and full-height heroes sit where Safari puts them. A full-width bottom bar also colours the strip under Safari's bar.
- Typing brings up Safari's keyboard with ↑, ↓ and ✓ above it, in English, or Russian when the typed text is Russian. The page scrolls so the field sits above the keyboard.
- The glass and the keyboard are light, or dark with `target.appearance` set to `"dark"`.

## Typing speed

"type slower" / "faster": `cps` on the type step. On a phone: 5 slow, 7 normal (the default), 11 fast.

## Not supported yet

Multi-finger gestures; landscape; Safari's bar at the top; video sizes other than 2560×1440 (phone) and 1206×2622 (plain phone). The page is drawn by Chrome's engine, so native form controls (selects, date pickers, checkboxes) look like Chrome's, not Safari's. Safari's scroll bar and its loading states aren't drawn. Keyboards other than English and Russian.
