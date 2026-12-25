# The take file (version 0)

A take is the exact list of steps a recording replays, in a JSON file named after the video: `takes/create-project.json` makes `takes/create-project.mp4`. The agent writes it while rehearsing; a script performs it. Check one with `take validate takes/create-project.json`.

```json
{
  "version": 0,
  "title": "Create a project",
  "target": { "kind": "web", "url": "http://127.0.0.1:4300/", "viewport": [1440, 900] },
  "theme": "default",
  "steps": [
    { "do": "hold", "ms": 1000, "mark": "start" },
    { "do": "click", "target": { "role": "button", "name": "New project" },
      "waitFor": { "visible": { "role": "dialog", "name": "New project" } } },
    { "do": "type", "target": { "label": "Name" }, "text": "Moodboard", "cps": 14 },
    { "do": "click", "target": { "role": "button", "name": "Create", "exact": true },
      "waitFor": { "visible": { "role": "heading", "name": "Moodboard" } } },
    { "do": "hold", "ms": 2000, "mark": "result" }
  ],
  "loop": "crossfade-to-start"
}
```

## Top level

| Field | Required | Default | Meaning |
|---|---|---|---|
| `version` | yes | | Always `0` for now. |
| `title` | yes | | Name of the demo. |
| `resolution` | | `[2560, 1440]` in a window or an iPhone; `[1920, 1080]` with `plain` or `target.focus`; `[1206, 2622]` for a `plain` phone | The video's size in pixels, `[width, height]`: even numbers from 240 to 3840, for any kind of video. `[3840, 2160]` is 4K, `[1080, 1920]` vertical, `[1080, 1080]` square. The window or the phone keeps its shape, as large as fits, in the middle. |
| `target.kind` | yes | | `"web"`, the only kind. |
| `target.url` | yes | | Page the take starts on, `http://` or `https://`. A self-signed certificate is accepted on `localhost` and other addresses on your own computer or network. For a site behind the browser's own password prompt (many staging sites), put the name and password in the address: `https://name:password@staging.boards.app/` (inside the password, write `/` as `%2F`, `#` as `%23`, `?` as `%3F` and `%` as `%25`). The video and the messages never show them, but they stay readable in this file, so keep it out of git. |
| `target.device` | | `"desktop"` | `"desktop"`: a browser window with a cursor. `"phone"`: the site's iPhone layout in an iPhone with iOS 27 Safari, in the middle of the video, with a finger that taps, drags and swipes instead of the cursor. No `viewport`, and no `hover` steps. How Safari's bar, the keyboard and the colours around the page behave: [references/mobile.md](../references/mobile.md). |
| `target.address` | | the URL's domain without `www.`, `m.` or a port; for a local URL blank in the browser window and the host (`localhost`, `127.0.0.1`) on the phone | What the window's address bar shows, e.g. `"boards.app"`. Use the product's real domain: the app usually runs on `localhost` while recording. Safari shows only the site, so a path (`"boards.app/projects"`) is shown on the first page only; when a step opens another page, the bar shows that page's site. It only affects composing, not recording. |
| `target.appearance` | | none: follows the site | `"light"` or `"dark"`. The site is asked for that mode, and the window and background match: a light window on #f2f2f2 or a dark one on #181b25. Left out, the window follows what the opening frame shows. A site without its own dark mode stays light in a dark window. A header pinned to the top of the page gives the toolbar its colour, as in Safari on a Mac, which holds that colour from the first click, key press or scroll until another page opens. On a phone it's the phone's own setting: the bar's glass and the keyboard are light (when left out) or dark by it, whatever the page shows. |
| `target.keyboard` | | `true` | Phones only. `true`: tapping a text field brings up the iPhone keyboard and the page moves up so the field sits above it. `false`: no keyboard; the text just appears in the field and the page doesn't move. |
| `target.focus` | | none: the whole page in a window | Film one component instead of the page: `{ "on": target, "room": … }`. `on` is the element, found like any target (it must match one). `room` is how far things fly or pop out of it, in page pixels: one number for all sides, `[top and bottom, sides]` or `[top, right, bottom, left]`; default `48`. No window, desktop only; a `scroll` step moves only a list inside it. How the picture is framed: [references/component.md](../references/component.md). |
| `target.login` | | none: starts signed out | The name of a saved login, e.g. `"boards.app"`: the take starts signed in. See [Saved logins](#saved-logins). |
| `target.locale` | | `"en-US"` | The language the site is asked for, written as language-COUNTRY: `"de-DE"`, `"pt-BR"`, `"ja-JP"`. Dates, numbers and prices the page formats itself follow it. A site that picks its language another way (the address, a saved setting, the country you are in) can keep its own. |
| `target.viewport` | | `[1440, 900]` | Desktop page size in CSS pixels. Left out, a vertical video gets `[768, 1024]` and a square one `[1024, 900]`, so its text stays readable. With `plain`, leave it out: the page then takes the video's shape (`[1920, 1080]` by default, `[768, 1365]` for 1080×1920) and fills it; a page of another shape gets bars beside it. The Safari window needs a page about 600 pixels wide for its toolbar to fit; `take validate` turns away a narrower one. For a narrow page use `"device": "phone"` or the `plain` theme. |
| `target.scale` | | `1.5` | How sharp the recorded frames are. Leave it out: the frames are always at least as sharp as the video shows the page, `1.5` in a window at the default size and up to `4` for a large `resolution` or a phone. `2` for the crispest small text; `1` records faster. |
| `theme` | | `"default"` | Folder in `themes/`. `"default"`: the page in a browser window, or in an iPhone, on a soft background. `"plain"`: just the page, with no window or background; on a phone, just the page filling the iPhone screen, with taps and the keyboard but no phone, status bar or Safari bar. |
| `ready` | | none | A condition (like `waitFor`), or a list of them, that must all hold before filming starts, e.g. `{ "visible": { "role": "button", "name": "Deposit" } }`. The loading isn't filmed, so the video opens on a finished page instead of placeholders. Checked after `setup`, for up to 30 s; then the take stops and says which condition never showed. Left out, Take waits only for the pictures on the first screen, up to 5 s, and for the page to stop changing, up to 3 s. |
| `setup` | | none | Steps done after the page opens and not filmed, written like `steps` and played fast: closing a cookie banner or a welcome pop-up, filling in a form, changing a setting, e.g. `[{ "do": "click", "target": { "role": "button", "name": "Reject all" } }]`. A step with `"optional": true` is skipped when its target doesn't show within 4 s, or leaves before Take reaches it, and the probe says so: use it for a banner that only shows sometimes. Filming starts once a page these steps open has loaded and a window they close has faded away. Anything the viewer should see belongs in `steps`. |
| `steps` | yes | | At least one step, performed in order. |
| `loop` | | `"crossfade-to-start"` | `"crossfade-to-start"`: the last frame dissolves back into the first (0.67 s) and the cursor glides home, so the video loops seamlessly. `"none"`: the video ends on the last frame, for videos that play once. |
| `cursor` | | `true` | `false`: the video and the storyboard draw no cursor, or no finger on a phone; every step still runs. Left out, a desktop take that never uses the pointer (no click, hover, drag, scroll or typing into a field) shows none either. |
| `sound` | | `true` | The page's own sound in the final video, each on the frame it was made on. `false`: a silent video. See [Sound](#sound). |

## Steps

Every step has `do`. Any step may also have `mark` (a unique name for that moment, e.g. `"result"`), `waitFor` (a condition to wait for after the step), `timeout` (how long that may take, in milliseconds; 10000 when left out) and `ms` (how long the step lasts, see [Timing](#timing)).

| `do` | Fields | What happens |
|---|---|---|
| `click` | `target`, `clicks`?, `hold`?, `button`?, `with`?, `confirm`? | The cursor travels to the element and clicks it; no separate hover step is needed. `"hold": 800` presses and holds for that many milliseconds. `"button": "right"` right-clicks, for a menu the app draws itself. `"with": ["Meta"]` holds ⌘ (or `"Shift"`, `"Alt"`, `"Control"`) during the click, as to pick several rows, and shows it at the bottom like a shortcut. `"clicks": 2` double-clicks (selects a word, opens an item), `3` triple-clicks (selects a line), and up to `20` clicks in quick succession, about 8 a second (mashing a like button). With `ms` on a step of more than 3 clicks they fill that length and speed up as they go: `"clicks": 16, "ms": 4000` starts about 0.4 s apart and ends at 8 a second. `target` may also be a point `[x, y]` (as in `drag`) for things no target names, like an icon that only shows on hover: hover the row first, read the point off that step's picture. |
| `hover` | `target` | The cursor travels to the element (or a point `[x, y]`) and rests there (to show a tooltip or hover state), through the closing hold too if this is the last thing it did. |
| `drag` | `from`, `to`, `confirm`? | The cursor presses at `from`, moves to `to` with the button held, and lets go: draws a shape, moves a slider, drops a card in a column. Each end is a [target](#targets) or a point `[x, y]` in CSS pixels from the page's top left, e.g. `[540, 330]`, for places no element names, like a spot on a drawing canvas. A slider is taken by its handle, and when both ends aren't on screen the page scrolls first. |
| `select` | `text` | Drags across those words so the highlight grows with the cursor and ends under it. Capitals and line breaks don't matter, bold or italic parts are fine, and the words must appear once. Desktop only. |
| `type` | `text`, `target`?, `cps`? = 14 (7 on a phone) | Clicks the field if `target` is given, then types at `cps` characters per second on average, with a person's rhythm that is the same on every retake. Without `target`, types into whatever has focus. On a phone the keyboard has to be up: typing where Safari would keep it down stops the take and says why. Give `cps` or `ms`, not both: with `ms` the typing speed follows from the length (between 5 and 40 characters per second; any time left over is a pause after). |
| `press` | `key`, `times`?, `confirm`? | A single key, e.g. `"Enter"`, `"Escape"`, or keys joined with `+`, e.g. `"Meta+A"`. The browser's key names: `Meta` (⌘), `Control`, `Alt` (⌥), `Shift`, `ArrowUp`…; `take validate` flags others (`Cmd`, `Esc`) and names the right one. Letters in a shortcut are sent lowercase, so `"Meta+K"` opens a ⌘K search; add `Shift` for a capital. A shortcut draws its keys at the bottom of the frame for a moment; a single key doesn't. `"times": 4` presses it that often (up to 50), about 7 a second, or spread over the step's `ms`. A phone has only one character, `Enter`, `Backspace` or `Space`, with a text field in focus. |
| `scroll` | `target` or `by: [x, y]`, `with`? | Scrolls an element into view, or by a distance in pixels. A heading, or a part taller than half the window, stops near the top, so what belongs to it shows below; anything else stops where it is comfortably in view. The page or list that holds the element moves, down or sideways, and the step fails if that can't bring it on screen. An element already on screen isn't scrolled to, and the probe says so; use `by` to move the page anyway. A `by` scroll goes to whatever is under the cursor, so it also zooms a map or scrolls a list there; `"with": ["Meta"]` holds that key while scrolling, as many canvases zoom. |
| `wait` | `for`, `film`? | Waits for a condition. The take fails if it isn't met within `timeout` ms. With `"film": false` nothing is filmed until the condition holds, and the video cuts straight from the step before it to what the page shows next: for something the viewer shouldn't sit through, like a video ad. |
| `hold` | `ms` | Nothing happens for `ms` milliseconds, so the viewer can take it in. |
| `appearance` | `to` | The computer switches to `"light"` or `"dark"` mode: a site that follows the system mode changes, with its own animation, and the window and background fade over 0.7 s. Give it an `ms` long enough for the site's animation, e.g. `2500`, and set `target.appearance` to the mode the video starts in. A toolbar coloured by the page's header follows only while the page hasn't been clicked, typed in or scrolled, so put this step first on such a page. Desktop only, and not in `setup`. |

`"confirm": "ok"` on a `click`, `press` or `drag` answers OK to the browser's own windows that the step opens ("Delete this?"). The window isn't shown: the video goes on as if it was accepted. Without it such a window stops the take.

How the cursor moves, and the pauses between steps, are decided by the driver, not written into the take, unless a step is given a length.

## Timing

`take probe` prints how long each step lasts in the video, from its start to the start of the next one. Without `ms` it's as long as the action takes (the cursor's travel, the typing, waiting for the app) plus a 0.45 s pause, or 1 s when the step opened something to look at, such as a menu, a tooltip or a dialog. With `"ms": 3000` the step lasts exactly 3 s: the action plays at its usual pace and the pause after it fills the rest, so the viewer sees the result longer. A `type` step fills it with slower or faster typing instead, and a `scroll` step with one slower scroll (a 2500 px scroll with `"ms": 6000` glides for about 5.5 s); `ms` never makes a scroll faster than its usual pace. A hold's `ms` is its length already. A length shorter than the action needs can't be met: the step runs at its usual pace with no pause after, and the probe says how long the action takes (`⚠ its "ms" gives it 0.5 s, and the action itself takes 1.20 s`).

Rehearsals play twice as fast, except while a step waits for the app, so a wait that passes there has as long in the recording.

## Targets

How to find an element. Give exactly one way, and prefer them in this order, since they survive redesigns best:

| Target | Finds | Example |
|---|---|---|
| `role` + `name`? | an element by what it is and its accessible name | `{ "role": "button", "name": "Create" }` |
| `label` | a form field by its label | `{ "label": "Name" }` |
| `text` | an element by its visible text | `{ "text": "Pricing page" }` |
| `placeholder` | a field by its placeholder | `{ "placeholder": "e.g. Moodboard" }` |
| `css` | a CSS selector: last resort | `{ "css": "#projects > li:first-child" }` |

Names and text match as a case-insensitive substring by default; add `"exact": true` to match the whole string exactly. A target must match exactly one element when the step runs; of several, the only one whose whole name is the one given is taken ("Create" next to "Create project"). Take looks in the page first, then in pages embedded in it (a consent banner, a payment form or a player in an iframe), so a target inside one is written the same way.

## Conditions

Used by `waitFor` and `wait.for`. Exactly one of:

- `{ "text": "Saved" }`: this text is on the page. It matches part of a longer text, unless `"exact": true` is added.
- `{ "visible": target }`: this element is showing.
- `{ "hidden": target }`: this element is gone, hidden or fully transparent.

The probe warns when there was nothing to wait for: what should appear was there before the step, or what should go away never showed.

## Sound

A video carries the sounds the page itself makes, landing on the frames they belong to: a click sound on the click, a chime when a notification arrives, a video playing in the page. Rehearsals are silent. A page that makes no sound gives a video with no sound track. Take catches:
- sounds a page makes with the browser's audio engine (Web Audio), as most click and notification sounds are made;
- `<audio>` and `<video>` elements and `new Audio(…)`, from their files (fetched with the take's login, if it has one);
- streamed players such as YouTube's, from the data the player loads.

Things that keep a sound from playing keep it out of the video too: a video behind a cookie dialog never starts, so close the dialog in `setup`. With the loop, the sound fades out as the picture crossfades back to the start. Each sound engine a page starts is caught for up to 3 minutes; past that Take says so.

Not caught: speech the browser reads aloud (speech synthesis), players that load their media in a background worker, and live streams from a camera or a call. A streamed video that seeks, changes quality or plays an ad may have its sound out of place after that moment.

## Saved logins

`take login https://boards.app` opens a browser window on that page. You sign in there as you normally would (Take never sees or types your password), then close the window. Take saves that browser's login as `~/.take/logins/boards.app.json`: outside the project and readable only by you. `--name` saves it under another name, for a second account on the same site.

A take with `"login": "boards.app"` in its target then starts every probe and recording signed in. When the login expires, the first screen shows the app signed out: run `take login` again and it refreshes. `take logout boards.app` forgets a login. If the site shows a captcha in the sign-in window, clear it yourself there before you close it. Logins that live only in session storage aren't saved yet, and Google's own sign-in page may still refuse the window.

## Validation

`take validate` reports every problem at once, each with where it is, and suggests a fix for likely typos:

```
✗ take validate: takes/create-project.json has 3 problems
  steps[1].taget: unknown field (did you mean "target"?)
  steps[1]: missing "target" (what to click)
  steps[3].do: unknown action "clik" (did you mean "click"?); use one of click, hover, drag, select, type, press, scroll, wait, hold, appearance
```

It checks the shape of the take only. Whether each target exists in the app is checked by running the take (`take probe`).
