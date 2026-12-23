# Component

The pipeline in [SKILL.md](../SKILL.md) still applies.

## One component

| The user asks | Do |
|---|---|
| "just the component", "only the button", "no browser, on white" | `target.focus` → `{ "on": target, "room": [top, right, bottom, left] }`: only that element, enlarged on white (black in dark mode), no window, 1920×1080 or the take's `resolution`. The element is always centred; size `room` to how far things fly or pop out of it (more room, smaller element), check the framing on the storyboard, then run. No `scroll` steps. |

## How the picture is framed

- The picture is the element plus its `room`, widened to the video's shape (16:9 unless `resolution` says otherwise), at most 5× zoom (384 page pixels wide in 16:9) and no larger than the page. A higher `resolution` of the same shape keeps the framing and adds detail. It stays put for the whole video, and the storyboard shows the same framing.
- The element is always in the middle, so the larger of top and bottom is kept on both, and the larger of left and right: hearts rising 180 px above a line need `[180, 32]`.
- Take hides everything else on the page when filming starts: its background, the text around the element, its parents' boxes. Anything the page opens or adds later (a menu, a dialog, a toast, a tooltip, flying particles) shows wherever it is, so leave `room` for it.
- The element has to fit in the page: for a tall one, `take probe` says which `viewport` to set. A step that opens another page stops the take.
- The element is scrolled to the middle first, so a footer can be filmed too. Light and dark switches (`appearance` steps) follow the page's own transition.
