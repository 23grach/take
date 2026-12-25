# From a request to a take

How to write `takes/<name>.json`. Every field: [take-format.md](take-format.md); search it for the one you need instead of reading it whole. Take moves the cursor like a person by itself (eased travel, a pause on the target, 0.45 s between steps, 1 s after one that opens a menu, a tooltip or a dialog, a stop where the hand doesn't cover the label), so the take only says *what* happens and *what to wait for*.

```json
{
  "version": 0,
  "title": "Create a project",
  "target": { "kind": "web", "url": "http://localhost:3000/", "address": "boards.app" },
  "steps": [
    { "do": "hold", "ms": 1000 },
    { "do": "click", "target": { "role": "button", "name": "New project" }, "waitFor": { "visible": { "role": "dialog", "name": "New project" } } },
    { "do": "type", "target": { "label": "Name" }, "text": "Moodboard" },
    { "do": "click", "target": { "role": "button", "name": "Create" }, "waitFor": { "visible": { "role": "heading", "name": "Moodboard" } } },
    { "do": "hold", "ms": 2000 }
  ]
}
```

- **Start with a 1 s hold and end with a 2 s hold on the result**, unless the user asks otherwise. The opening is short on purpose: a video in a feed has to show something happening within its first second. The last step before the closing hold should be something the viewer can see changed.
- No other holds, except a pause the user asked for.
- **Wait after anything that changes the page.** A click that opens a dialog, saves, navigates or loads gets a `waitFor` on what appears. Then the video never cuts into a half-finished change, and a wrong click fails right there.
- Leave out what the user didn't ask for: `viewport` (1440×900), `scale`, `resolution`, `theme`, `loop` (it loops) and `cursor` have defaults.
- Use real-looking content: "Moodboard", not "test123".

## Steps

| The user says | Step |
|---|---|
| click, tap, open | `click` on its target |
| hover "Share" | `hover`, only to show a tooltip or a hover state, or to move the cursor off something it covers; a click already travels there |
| type "Moodboard" into Name | `type` with `target`; it clicks the field itself |
| change Name to "Moodboard" (the field has text) | `click` the field, `press` `Meta+A`, then `type` without a target. On a phone, `press` `Backspace` with `"times"`, once for each character |
| press Enter, Cmd+K, go down three results | `press` with `Enter`, `Escape`, `Meta+K`; `ArrowDown` with `"times": 3`. A shortcut draws its keys at the bottom of the frame |
| "Saved" appears | `waitFor` on the step before it, or a `wait` step if nothing triggers it directly |
| scroll to "Pricing", scroll down | `scroll` with `target`, or `by: [0, 600]` |
| scroll slowly, glide down the page | one `scroll` with `"ms"`, about 2 s per screen. Several scrolls would move in pulses |
| zoom in on the map | `hover` a point on the map, then `scroll` `"by": [0, -300]`: a scroll goes to what's under the cursor |
| drag "Card" to "Done", move the slider to 50%, draw a box | `drag` with `from` and `to`: targets, or points `[x, y]` on a canvas or a slider. Read points off the rehearsal's pictures (`step-NN.png` is the page at its own size) |
| select "started this morning" | `select` with `text`: the words as written, once on the page. Desktop only |
| click an icon that only shows on hover and has no name | `hover` its row, probe, read the point off that step's picture, then `click` with `"target": [x, y]` |
| click the heart 12 times quickly | one `click` with `"clicks": 12` (up to 20), about 8 a second. With `ms` they speed up |
| select a word, a line | `click` with `"clicks": 2`, or `3` |
| right-click, press and hold, Cmd-click, Shift-click | `click` with `"button": "right"`, `"hold": 800`, `"with": ["Meta"]` or `["Shift"]` |
| delete it, and the browser asks "Are you sure?" | `"confirm": "ok"` on that step: it's answered, not shown |
| start with the form filled in, with the setting on | the same steps in `setup` |
| slowly, quickly (typing) | `cps` 8, 22 (normal 14). On a phone 5, 11 (normal 7) |
| pause 1 s | `hold` |
| show the dialog for 3 s, this step takes 2 s | `"ms"` on that step: it lasts exactly that long |
| in German, the Spanish site | `target.locale`: `"de-DE"`, `"es-ES"`. Names in targets are then the ones the page shows in that language. A site that goes by where the computer is has its own setting in the address (`?hl=en`, `/en-us/`) |

Some pages need more:
- **An intro animation on load**: `ready` on what the finished page shows, or `"setup": [{ "do": "hold", "ms": 2500 }]`, as long as the intro.
- **A toast at the end** is good: it says what happened. If the loop would fade it into the first picture, the probe says so and gives the step to add.
- **A video that plays an ad first** (YouTube): `{ "do": "wait", "for": { "visible": { "css": "#movie_player.playing-mode:not(.ad-showing)" } }, "timeout": 60000, "film": false }`: the ad plays off camera. Some days the video waits to be started: put `{ "do": "click", "target": { "css": ".ytp-large-play-button" }, "optional": true }` last in `setup`, which presses play only when it has to.
- **A label on a canvas shape**: `click` the shape's edge, `press` `Enter`, `type` without a target, `press` `Escape`. Check the picture: a double-click often lands on a handle.
- **A date picker**: choose days it shows without paging, and tell the user the take needs new dates once those have passed.

## Targets

Take names from the outline, in this order:

1. `{ "role": "button", "name": "New project" }`
2. `{ "label": "Name" }` for a form field, or `{ "placeholder": "…" }` when it has no label.
3. `{ "text": "…" }` for things that aren't controls (a card title).
4. `{ "css": "…" }` only when the outline or a message offers it, or for a name that is nothing but a live number.

A name matches part of the element's name, so leave out numbers that change: `comments`, not `123 comments`; a full name wins over longer ones (`Create` next to `Create project`). A target must match exactly one visible element.

## Length

Aim for 3–7 steps and 8–20 s. If a request is much longer, suggest two videos.

"Shorter" with no number: cut the holds and `"ms"` lengths that run past the action by 25–50%, the closing hold last. Cut pauses, never steps.
