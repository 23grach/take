# Desktop

The pipeline in [SKILL.md](../SKILL.md) still applies. A window video is 2560×1440.

## No window

| The user asks | Do |
|---|---|
| "no window", "just the page", "plain 1920×1080" | `theme` → `"plain"` and `target.viewport` → `[1920, 1080]`: the page fills a 1920×1080 video, no window or background. The viewport changes the layout, so probe again, then run. |

## Not supported yet

Video sizes other than 2560×1440 (window) and 1920×1080 (`plain`, just the page).
