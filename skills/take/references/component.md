# Component

The pipeline in [SKILL.md](../SKILL.md) still applies.

## One component

| The user asks | Do |
|---|---|
| "just the component", "only the button", "no browser, on white" | `target.focus` → `{ "on": target, "room": [top, right, bottom, left] }`: only that element, enlarged on white (black in dark mode), no window, 1920×1080 or the take's `resolution`. The element is always centred; size `room` to how far things fly or pop out of it (more room, smaller element) and check the framing on the storyboard. The page itself stays still: a `scroll` step moves only a list inside the component. |

## How the picture is framed

- The picture is the element plus its `room`, widened to the video's shape (16:9 unless `resolution` says otherwise), at most 5× zoom (384 page pixels wide in 16:9). A higher `resolution` of the same shape keeps the framing and adds detail. It stays put for the whole video, and the storyboard shows the same framing.
- It stands on white (black in dark mode). One that would vanish there, like a white card with no border or shadow, gets light grey instead (dark grey in dark mode).
- The element is always in the middle, so the larger of top and bottom is kept on both, and the larger of left and right: hearts rising 180 px above a line need `[180, 32]`.
- Take hides everything else on the page when filming starts: its background, the text around the element, its parents' boxes. Anything that opens above the page later (a menu, a dialog, a toast, a tooltip, flying particles) shows wherever it is; other parts of the page that load later stay hidden. When it ends up outside the picture, a ⚠ names the step and the `room` that fits it, or says to film the whole page when no room would. A component the site swaps for a new copy, as many do after a click, stays in the picture.
- The cursor waits beside the component, not on it.
- The page grows by itself for an element larger than it. A step that opens another page stops the take. An element inside an embedded page (a Storybook story) can't be filmed from outside: the probe names the address to film instead.
- Light and dark switches (`appearance` steps) follow the page's own transition.
