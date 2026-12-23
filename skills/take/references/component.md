# Component

The pipeline in [SKILL.md](../SKILL.md) still applies.

## One component

| The user asks | Do |
|---|---|
| "just the component", "only the button", "no browser, on white" | `target.focus` → `{ "on": target, "room": [top, right, bottom, left] }`: only that element, enlarged on white (black in dark mode), 1920×1080, no window. The element is always centred; size `room` to how far things fly or pop out of it (more room, smaller element), check the framing on the storyboard, then run. No `scroll` steps. |

## How the picture is framed

- The picture is the element plus its `room`, widened to 16:9, at most 5× zoom (384 page pixels wide) and no larger than the page. It stays put for the whole video, and the storyboard shows the same framing.
- The element is always in the middle, so the larger of top and bottom is kept on both, and the larger of left and right: hearts rising 180 px above a line need `[180, 32]`.
- Take hides everything else on the page when filming starts: its background, the text around the element, its parents' boxes. Anything the page adds later (a tooltip, a menu, flying particles) shows wherever it is.
- The element is scrolled to the middle first, so a footer can be filmed too. Light and dark switches (`appearance` steps) follow the page's own transition.

## Not supported yet

Video sizes other than 1920×1080 (`target.focus`, one component).
