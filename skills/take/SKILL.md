---
name: take
description: Make a demo video of a web app from a plain-text scenario. Plays the steps in the real app at human pace, records frames straight from the browser, and composes a finished 60 fps MP4 with a browser window, cursor and a seamless loop, the site's mobile layout in an iPhone or alone as a vertical video, just the page, or a single component on white, in any resolution (2560×1440 by default for a window). Use when the user asks for a demo video, product video, screen recording, walkthrough clip or "video of the app doing X", or wants an existing take re-recorded or changed.
---

# Take

You turn the user's scenario into an exact `take.json`, prove every step works in a rehearsal, show the user the timeline and wait for them to press Record, then a script records and composes the video. You are never in the loop while recording: everything you decide goes into `take.json`.

The CLI lives in this skill's base directory, the folder that holds this `SKILL.md`: run it as `node <base>/bin/take <command>`. Below, `take` means that.

**Before first use:** if `<base>/node_modules` is missing (a fresh install), run `npm ci --omit=dev` in `<base>` once, then `take doctor`. If `npm ci` ends with an error, the packages may still be in and only the browser or ffmpeg download failed; `take doctor` lists that with the fix. When `take doctor` reports problems, tell the user in one short list what is missing and what each fix does, and offer to run the fixes yourself (Take's own ffmpeg or Chromium download). Give the user the exact command for a fix you can't finish: one that asks for a password (`sudo`), or a new Node from nodejs.org. Run `take doctor` again once they say it's done, and continue with their video.

| Command | Does |
|---|---|
| `take doctor` | Checks Node, the browser, ffmpeg and whether a newer Take is published; each problem comes with its fix. Run it the first time you use Take in a session, and whenever a command fails for a reason that isn't the take. |
| `take login <url>` | Opens a browser window where the user signs in themselves; saves that login under the site's domain (`--name` for another) when they close it. |
| `take logout <name>` | Forgets a saved login. |
| `take validate takes/<name>/take.json` | Checks the file's shape and explains every problem. |
| `take probe takes/<name>/take.json` | Plays the take in the app without recording, twice as fast as the video (`--slow`: at the video's pace, for a step that fails only because the app hadn't caught up). Prints the timecoded script when every step passes; on a failure, the reason and what the page had instead. Writes `probe/storyboard.jpg`, and for each step a picture and an outline: `step-00.*` is the first screen, `step-NN.*` the screen after step NN. The last storyboard that passed stays as `storyboard.passed.jpg`. |
| `take run takes/<name>/take.json` | Records, composes and checks: `out/<name>.mp4` and `out/<name>.contact.jpg`. Once the check passes it deletes its working files: `capture/`, `probe/` and the video this one replaces (`--keep` leaves them). Exit code 1 if the check fails. A step that fails while recording leaves its screen in `failed/`. |
| `take compose takes/<name>/capture --address …` | Composes again without re-recording (address, theme), from the frames of a failed check, `take run --keep` or `take record`. |

Read when you need it: [docs/pacing.md](docs/pacing.md) (turning a scenario into a take), [docs/take-format.md](docs/take-format.md) (every field; look up the row you need), [docs/scenario-format.md](docs/scenario-format.md) (what the user writes), [docs/review-checklist.md](docs/review-checklist.md) (what to look for before showing anything).

## Workflow

Work in the user's project. Each video gets its own folder `takes/<name>/` (`<name>` from the title, lowercase with dashes) holding `scenario.md` and `take.json`; the CLI adds `out/` with the video, and `probe/` and `capture/` while it works. If the project is a git repository, offer once, when you deliver, to add `takes/*/probe/`, `takes/*/capture*/` and `takes/*/out/` to `.gitignore`.

### Target

Before intake, read exactly one file below and follow it until the target changes. Desktop is the default. Ask once, with anything else you must ask, only when the request fits two rows ("no browser" alone). A phone with a plain page is the phone file. Tablets aren't supported: say so and offer the closest of these three.

| Target | The request | Read |
|---|---|---|
| Mobile | "on a phone", "mobile version", `Size: phone` | [references/mobile.md](references/mobile.md) |
| Component | "just the component", "only the button", "no browser, on white", an `Only:` line | [references/component.md](references/component.md) |
| Desktop | a browser window, "no window", "just the page", "plain 1920×1080", or no target named | [references/desktop.md](references/desktop.md) |

### 1. Intake

Get the scenario: a file the user points to, or their words in chat, which you write into `takes/<name>/scenario.md` in the [scenario format](docs/scenario-format.md). It needs a title, the app and the steps; fill the rest from defaults. When a local app comes with no address to show in the window, pick the product's real domain yourself (from the project's name, `package.json`, the page title or the logo) and don't ask: the user sees it with the settings at **Record?**. Ask once, in one message, only for what you can't find out yourself:
- the app's URL, if it isn't running and you can't tell from the project (`package.json` scripts, a dev server you can start);
- anything in the steps you can't map to the app after looking at it.

### 2. Prepare

Make sure the app answers at its URL. If it doesn't, start it the way the scenario or the project says (in the background) and wait until it answers. The video starts on that URL in a fresh browser: no cookies, empty local storage, signed out, unless the take names a saved login.

`Before:` in the scenario describes the state the video starts in. Take can reach states the start URL gives (a route, a query parameter, seeded demo data the app loads itself) and a signed-in account:
- **Signed in.** Set `target.login` to the site's domain (e.g. `"boards.app"`). If `take validate` says there's no saved login yet, or the first screen shows the app signed out, get one of these in the background, then probe again:
  - `take login <url>`: tell the user, in one message, that a browser window has opened where they sign in themselves and then close it.
  - `take login <url> --from-chrome`, if they say they're signed in to the site in their own Google Chrome: tell them, in one message, to click **Allow** when Chrome asks to "allow remote debugging" (Chrome's name for this connection; Take copies only that site's cookies and disconnects). The first time they also turn it on at chrome://inspect/#remote-debugging, and on a Mac the app running you needs Full Disk Access; the command's error says which is missing.

  Never type a password, a code or any other secret yourself, and never read or print the saved login file.
- Anything more (a particular record, a setting on): say what is missing and how the user could provide it (a demo mode, a seed script, a URL that opens that state).

Cookie banners and welcome pop-ups: close them in the take's `setup` steps (done after the page opens, not filmed). Take doesn't close them by itself. Give a step `"optional": true` when the banner only shows sometimes. Use `setup` only for getting things out of the way, never to reach a state. A signed-in video shows a real account, so look out for personal details on screen (balance, email, phone, account ID) and mention them when asking to record.

### 3. Rehearse

Write `take.json` following [docs/pacing.md](docs/pacing.md), and prove it with `take probe`.

Turns are what a rehearsal costs. Put what doesn't wait on a result into one message: edit `take.json` and run the probe together, and open the storyboard together with whatever you read next. The outline you need is already in the probe's output; open a `step-NN.outline.yml` only for a step that passed when you need the screen it led to. Open a single step's picture only when the storyboard is too small to tell.

1. Probe the opening hold alone. It prints the first screen's outline: the page's roles and names, exactly as targets use them. The outline ends with ready `css` targets for what a role and name can't pick (an icon-only close button, two "Sign up" buttons), each with where it is on screen. Use them as they are; don't write your own scripts to inspect the page. Look at `probe/storyboard.jpg`.
2. Add the steps. Targets on the first screen come from that outline; for screens that only appear later, write your best guess, probe, and correct it from the outline after the step that opened it.
3. If a step fails, the message says which, why and what to do. The driver already waits out the ordinary things (slow loading, elements off screen, a toast over a button, a button that enables late, a list that re-renders), so a failure means something real: fix the target or the wait, and probe again. What the messages leave to you:
   - `can't find …`: the name is wrong, or the element appears only after something you haven't done yet.
   - `N elements match …`: when the name holds a number that changes ("Issues (871)"), take the `css` the message gives, not `"exact": true`.
   - `is covered by …`: a banner or welcome pop-up goes in `setup`; a dialog the story opened needs a step that closes it.
   - `stayed disabled`: a step before it didn't do what the app needs (a required field is still empty).
   - The app is broken, not running, hangs or has a bad certificate: tell the user what the message says. Don't work around it or keep retrying.
   - A list, calendar, window or tab the browser opens itself can't be filmed: do what the message says instead, don't retry the click.
   - A bot check: do what the message says. Never click through it, solve a captcha or retry in a loop. For `error 403`, or a captcha that keeps coming back at sign-in, ask the user to clear it **once** in the `take login` window, then probe again with `target.login`. If it still fails, say so plainly and stop; don't attach to their everyday Chrome or control their Mac.
   - `no screen` on a server or in a container: run the same command with `xvfb-run -a` in front.
   - A site that asks for a user name and password in the browser's own prompt: the user adds them to `target.url` themselves. Never ask for them in chat, and keep that `take.json` out of git.
4. A `⚠` means the step ran but may not do what you meant: look at its picture. A ✓ only means the step ran and its wait held, so on canvases and pages that react to every key, check that each picture shows what the scenario says. Pass a note about a visible window on to the user before the window appears.

Repeat until every step passes. If the same step still fails after three tries, stop and tell the user what you see on the page.

### 4. Approve (the one question)

Every video waits here for the user's yes, even when they asked for it in one message: the scenario is not the approval, and the video isn't delivered or called done before it.

First check the storyboard against the first part of [docs/review-checklist.md](docs/review-checklist.md) and fix what you can. Then, so the user doesn't wait after saying yes, start `take run takes/<name>/take.json` in the background in the same message that asks **Record?**, when your host can keep a background command running after your turn ends; otherwise run it after the answer. Say no more about it than one short line ("I'm recording it meanwhile, so it'll be ready when you say Record"). If the user asks for any change instead, stop that run before you edit or probe again, and start a new one with the next **Record?**.

When `out/` already holds a finished video, don't record ahead: that would replace it before the user says yes.

The storyboard is for you: don't show it unless the user asks. Show the user, in this order:
1. **The timeline**, from the timecoded script at the end of the probe's output, as a table: start, length, and one plain-language line per step (what the viewer sees, not the probe's labels), then the loop and the total length.
2. The settings you chose (address, loop, resolution, sound, cursor), and anything personal on screen in a signed-in video.

Say they can change any step's length ("make the dialog stay 3 s", "type slower"). Then end your turn with one question, **Record?**, answered by a **Record** button (first) and a **Change timing** button when your host has buttons or a question tool, otherwise as the last line of your message. A new length goes into that step's `"ms"` ([Timing](docs/take-format.md#timing)); probe again, show the new timeline and ask again. A `⚠ … it can't be under …` means the step can't be that short: tell the user the shortest it can be. Any other change goes back to step 3. Record only after the user answers Record or says yes in their own words.

### 5. Record

When the user says Record, wait for the background `take run` to finish (or start it now if there is none). Expect a few seconds of work per second of video. Don't use `--mode live` for a video you deliver: it's a quick draft and stutters on fast animations. Pass on to the user whatever Take prints about an update; it updates itself after the recording.

The video carries the page's own sound, each on its frame; `"sound": false` makes it silent. What is and isn't caught: [Sound](docs/take-format.md#sound).

### 6. Check

Read the report `take run` prints and look at `out/<name>.contact.jpg`, following the second part of the [review checklist](docs/review-checklist.md): it says what to do about each ⚠ and ✗. If a step failed during recording, look at `failed/screen.png` and its outline, probe again, fix, run again. Once you have looked, delete the contact sheet. Never patch the video by hand: every fix goes into `take.json` and is recorded again.

### 7. Deliver

Give the user the MP4 path, its length and its resolution. Say that `scenario.md` and `take.json` stay in the folder, so the video can be changed or re-recorded later by asking. A new recording replaces the old one; if the user wants both, record the new one with `--out out/<other name>.mp4`.

Then offer one concrete cut and what it saves, picked from the timeline (for example "the dialog holds 3 s; 1.5 s would make the video 1.5 s shorter"), not a list of options. Skip it when the video has nothing to cut.

## Changing a video later

Change `take.json`, then do what the last column says. "Ask" means: probe, show the new timeline and ask **Record?** again (step 4).

| The user asks | Change | Then |
|---|---|---|
| "no loop" / "loop it" | `loop` → `"none"` / `"crossfade-to-start"` | run |
| "no cursor", "no finger" / "show the cursor" | `"cursor": false` / leave `cursor` out. Clicks, taps and scrolls stay | run |
| "no sound", "mute it" | `"sound": false` | run |
| "dark mode", "light mode" | `target.appearance` → `"dark"` / `"light"`; left out, it follows the site | probe, run |
| "switch to dark and back", "show the theme change" | An `appearance` step for each switch (`{ "do": "appearance", "to": "dark", "ms": 2500 }`), and `target.appearance` set to the mode the video starts in | probe, run |
| "in German", a site in the wrong language | `target.locale` → e.g. `"de-DE"`. The words change, so take the targets from the new outline. A site that ignores it has its own setting ([pacing](docs/pacing.md)) | probe, run |
| "change the address" | `target.address` | run |
| "in 4K", "1920×1080", "square", "for Reels" | `resolution` → `[width, height]`, e.g. `[3840, 2160]`, `[1080, 1080]`, `[1080, 1920]` | run; with `plain`, probe first: the page takes the video's shape |
| "show the result longer", "pause after X" | Change or add `hold` steps | probe, run |
| "shorter", "faster", "too slow" | Cut holds and step lengths as [Length](docs/pacing.md#length) says | ask |
| "make step 3 last 4 s", "the dialog should stay longer" | `"ms"` on that step | ask |
| "type slower" / "faster" | `cps` on the type step: 8 slow, 14 normal, 22 fast (the phone has its own speeds) | probe, run |
| The first frame shows placeholders, empty banners or skeletons | Add `ready`: what the loaded page shows, e.g. `{ "visible": { "role": "button", "name": "Deposit" } }` (a list if several things load separately) | run |
| "the app changed", "re-record" | Fix any step the probe says fails | probe, run |
| The first screen is signed out, "sign in again" | `take login <url>` | probe, run |
| A new step or a different flow | Edit the scenario | rehearse from step 3 |

## Not supported yet

- Setup off camera other than signing in and closing things in `setup` (no filling in forms or choosing settings).
- Anything the browser or the system draws outside the page: native lists of choices and suggestions, date and colour pickers, file and print windows, alert and confirm windows, a second tab or window. A step that opens one stops the take.
- Animated SVG files shown as a picture (`<img>`), and GIFs written into a style sheet or inside a page embedded from another site, at their true speed: they play too fast in a final video, and right in a `--mode live` draft. GIFs and other animated pictures, SVG drawn in the page itself, CSS and script animations and `<video>` are exact (recording takes longer while a video is on screen).

Say so plainly when a scenario needs something listed here or in the target reference, and offer the closest version that works.

Never change Take itself (anything in `<base>`: its code, docs, plan or themes) to get a video done, even when a fix looks small. Work only in the user's project. When Take can't do something, say what is missing; the user decides whether Take should learn it.
