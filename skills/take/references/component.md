# Component

The pipeline in [SKILL.md](../SKILL.md) still applies.

## One component

| The user asks | Do |
|---|---|
| "just the component", "only the button", "no browser, on white" | `target.focus` → `{ "on": target, "room": [top, right, bottom, left] }`: only that element, enlarged on white (black in dark mode), 1920×1080, no window. The element is always centred; size `room` to how far things fly or pop out of it (more room, smaller element), check the framing on the storyboard, then run. No `scroll` steps. |

## Not supported yet

Video sizes other than 1920×1080 (`target.focus`, one component).
