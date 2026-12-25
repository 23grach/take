---
name: take
description: Make a demo video of a web app from a plain-text description. Plays the steps in the real app at human pace, records frames straight from the browser, and composes a finished 60 fps MP4 with a browser window, cursor and a seamless loop, the site's mobile layout in an iPhone or alone as a vertical video, just the page, or a single component on white, in any resolution (2560×1440 by default for a window). Use when the user asks for a demo video, product video, screen recording, walkthrough clip or "video of the app doing X", or wants an existing take re-recorded or changed.
---

# Take

You turn the user's words into an exact take (a JSON file), prove every step works in a rehearsal, record it, check the video and hand it over. The user gets the finished video from one request: don't ask them to approve the steps, the settings or the timing. Ask only when you can't go on without them (a sign-in, an app you can't find or start).

The CLI is in this skill's folder: `node <base>/bin/take <command>`, where `<base>` holds this `SKILL.md`. Below, `take` means that.

**First use:** if `<base>/node_modules` is missing, run `npm ci --omit=dev` in `<base>`, then `take doctor`. It names each problem with its fix: offer to run the fixes, and give the user the exact command for one you can't finish (`sudo`, a new Node). Run `take doctor` again whenever a command fails for a reason that isn't the take.

| Command | Does |
|---|---|
| `take probe takes/<name>.json` | Rehearses the take without recording. Prints every step with its length, how many `setup` steps were done, or the reason a step failed and what the page had instead. Makes a storyboard, and for each step a picture and an outline (`step-00` is the first screen, `step-NN` the screen after step NN). `--slow`: at the video's pace, for a step that fails only because the app hadn't caught up. |
| `take run takes/<name>.json` | Records, checks, and saves `takes/<name>.mp4`. Exit code 1 if a step or the check fails. |
| `take compose takes/<name>.json --address …` | Makes the video again with another address or theme, without recording: after a failed check or `take run --keep`. |
| `take login <url>`, `take logout <name>` | Saves or forgets a sign-in, see [Sign-in](#sign-in). |

## Workflow

A video takes about six messages: read, rehearse, look, record, look, hand over. Every extra one costs the user, so put everything that doesn't wait on a result into one message.

### 1. Read

In one message, read [docs/pacing.md](docs/pacing.md) (how to write a take), [docs/review-checklist.md](docs/review-checklist.md) and the page of the target, and find the app's URL and its product's domain (`package.json`, the README, the page title):

| Target | The request | Read |
|---|---|---|
| Desktop (the default) | a browser window; "no window", "just the page", "plain 1920×1080" | [references/desktop.md](references/desktop.md) |
| Mobile | "on a phone", "mobile version", "vertical video of the app" | [references/mobile.md](references/mobile.md) |
| Component | "just the component", "only the button", "no browser, on white" | [references/component.md](references/component.md) |

Tablets aren't supported: say so and offer the closest of these. If the app isn't running, start it the way the project says, in the background. Every take opens its URL in a fresh browser: no cookies, empty storage, signed out.

### 2. Rehearse

Write `takes/<name>.json` in the user's project, named from its title in lowercase with dashes, and run `take probe` on it in the same message.

- **Write all the steps at once** when the request names the controls, with your best guess for targets you can't know yet. Otherwise probe the opening hold alone: it prints the first screen's outline, with the roles and names targets use and ready `css` targets for what a name can't pick. Don't write your own scripts to inspect the page.
- **When a step fails**, the message says which, why and what to do, and shows what the page had at that point. Take already waits out slow loading, elements off screen and buttons that enable late, so a failure means something real. A banner in the way goes in `setup`; a button that stays disabled usually means a step before it is missing.
- **Tell the user, don't work around it**, when the app is broken, not running or has a bad certificate, or shows a bot check: never click through one, solve a captcha or try the same site again and again. For an `error 403`, or a captcha that keeps coming back at sign-in, ask them to clear it **once** in the `take login` window. If a site asks for a password in the browser's own prompt, they add it to `target.url` themselves; keep that take out of git.
- **After three tries at the same step**, stop and tell the user what you see on the page.
- **When every step passes**, open the storyboard and go through the first part of the checklist. A ✓ only means the step ran and its wait held. A `⚠` means it may not do what you meant: look at its picture.

**Before filming.** `setup` steps run after the page opens, fast and not filmed. Close cookie banners and welcome windows there, with `"optional": true` for one that only shows sometimes. The probe names a cookie window, a country bar or a chat button it sees and gives the step that refuses or closes it: add that step and probe again, since a second window may come after the first. Refuse cookies, never accept them for the user; if there is no way to refuse, leave the window and tell them. Prepare the screen there too when the story starts later: a form already filled in, a setting changed, another page opened.

### 3. Record and check

Run `take run`: two to four seconds of work per second of video on a fast computer, plus the time the site takes to open; more on a slow computer or a heavy site. Then open the contact sheet it names and go through the second part of the checklist. If something is wrong, fix the take, probe and run again; never patch the video by hand. `--mode live` makes a quick draft with half the pictures and softer text: it shows the same thing sooner, but isn't a video to deliver.

### 4. Hand over

Give the user the video's path, its length and its resolution, in a sentence or two. Then say, only when it applies:
- what personal details show on screen (balance, email, phone, account ID);
- a ⚠ you left in, and why it's harmless;
- what Take printed about an update.

Say once that they can ask for changes ("type slower", "no loop", "hold the result longer"): the steps stay in `takes/<name>.json`. A new recording replaces the video; if they want both, use `--out takes/<other name>.mp4`. Take's working files are in the hidden `takes/.take/`, emptied when a video passes.

## Sign-in

A take starts signed in with `"login": "<the site's domain>"` in its `target`. If there's no saved login yet, or the first screen shows the app signed out, run one of these in the background, then probe again:
- `take login <url>`: tell the user, in one message, that a browser window has opened where they sign in themselves and then close it.
- `take login <url> --from-chrome`, if they say they're signed in to the site in their own Google Chrome: tell them, in one message, to click **Allow** when Chrome asks to "allow remote debugging" (Chrome's name for this connection; Take copies only that site's cookies and disconnects). The first time they also turn it on at chrome://inspect/#remote-debugging, and on a Mac the app running you needs Full Disk Access; the command's error says which is missing.

Never type a password, a code or any other secret yourself, and never read or print a saved login file.

If the video has to start in another state (a particular record, a setting on), look for a URL that opens it, demo data or a seed script in the project, or reach it with `setup` steps. If none of these gets there, say what is missing.

## Changing a video later

Change the take, then probe and run in one command (`take probe … && take run …`). A run that passes deletes the storyboard, so for a new video look at it before you run. "Run" alone is enough where the table says so.

| The user asks | Change | |
|---|---|---|
| "no loop" / "loop it" | `loop` → `"none"` / `"crossfade-to-start"` | run |
| "no cursor", "no finger" | `"cursor": false`. Clicks, taps and scrolls stay | run |
| "no sound", "mute it" | `"sound": false` | run |
| "change the address" | `target.address` | run |
| "in 4K", "1920×1080", "square", "for Reels" | `resolution` → `[width, height]`, e.g. `[3840, 2160]`, `[1080, 1080]`, `[1080, 1920]` | run; for a vertical or square one, or with `plain`, probe first: the page takes a shape that suits the video |
| "now on a phone" | `target.device` → `"phone"`, no `viewport`, no `hover` steps; read [references/mobile.md](references/mobile.md) | |
| "dark mode", "light mode" | `target.appearance` → `"dark"` / `"light"`; left out, it follows the site | |
| "show the theme change" | An `appearance` step for each switch (`{ "do": "appearance", "to": "dark", "ms": 2500 }`), and `target.appearance` set to the mode the video starts in | |
| "in German", a site in the wrong language | `target.locale` → e.g. `"de-DE"`. The words change, so take the targets from the new outline | |
| "show the result longer", "pause after X" | Change or add `hold` steps | |
| "make step 3 last 4 s", "the dialog should stay longer" | `"ms"` on that step. A `⚠ … the action itself takes …` names the shortest it can be | |
| "shorter", "faster", "too slow" | Cut holds and step lengths as [Length](docs/pacing.md#length) says | |
| "type slower" / "faster" | `cps` on the type step: 8 slow, 14 normal, 22 fast (on a phone 5, 7, 11) | |
| The video opens on placeholders or skeletons | `ready`: what the loaded page shows, e.g. `{ "visible": { "role": "button", "name": "Deposit" } }` | run |
| "the app changed", "re-record" | Fix any step the probe says fails | |

An older take may be a folder, `takes/<name>/take.json`, with its video in `out/`. It works the same way; leave it where it is.

## Not supported yet

- Uploading files.
- Showing anything the browser or the system draws outside the page: native lists of choices and suggestions, date and colour pickers, file and print windows, alert and confirm windows (`"confirm": "ok"` answers them unseen), tooltips from a `title`, a second window. A link that opens a new tab opens in the same page instead.
- Animated SVG files shown as a picture (`<img>`), and GIFs written into a style sheet or inside a page embedded from another site, at their true speed: they play too fast.

Say so plainly when a request needs something listed here or in the target's page, and offer the closest version that works.

Never change Take itself (anything in `<base>`) to get a video done, even when a fix looks small. Work only in the user's project. When Take can't do something, say what is missing; the user decides whether Take should learn it.
