# Mobile

The pipeline in [SKILL.md](../SKILL.md) still applies.

## Phone

| The user asks | Do |
|---|---|
| "on a phone", "mobile version" | `target.device` → `"phone"` and no `viewport`: the iPhone layout in an iPhone on the same 2560×1440 video. Phones have no hover, so tap instead or drop `hover` steps; probe again (the layout changes), then run. |

## Typing speed

"type slower" / "faster": `cps` on the type step. On a phone: 5 slow, 7 normal (the default), 11 fast.

## Not supported yet

Multi-finger gestures; phones in the `plain` theme; video sizes other than 2560×1440 (phone).
