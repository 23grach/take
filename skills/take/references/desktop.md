# Desktop

The pipeline in [SKILL.md](../SKILL.md) still applies. A window video is 2560×1440, or the take's `resolution`: the window sits in the middle. The page is 1440×900, in a vertical video 768×1024 and in a square one 1024×900, so its text can be read; `target.viewport` sets another size.

## No window

| The user asks | Do |
|---|---|
| "no window", "just the page", "plain 1920×1080" | `theme` → `"plain"` and no `viewport`: the page fills the video, 1920×1080 or the shape of the take's `resolution` (768 wide in a vertical video, 1024 in a square one), with no window or background. The page size changes the layout, so probe again after switching. |
