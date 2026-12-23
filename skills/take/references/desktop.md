# Desktop

The pipeline in [SKILL.md](../SKILL.md) still applies. A window video is 2560×1440, or the take's `resolution`: the window keeps its shape and sits in the middle, so in a vertical video it is small. For a vertical or square video, offer the phone or `plain` first.

## No window

| The user asks | Do |
|---|---|
| "no window", "just the page", "plain 1920×1080" | `theme` → `"plain"` and no `viewport`: the page fills the video, 1920×1080 or the shape of the take's `resolution`, with no window or background. The page size changes the layout, so probe again after switching. |
