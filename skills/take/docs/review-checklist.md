# Review checklist

What the agent checks itself before showing anything to the user. Fix what can be fixed in `take.json`; mention what can't.

## 1. Storyboard (before asking to record)

Open `probe/storyboard.jpg`.

- **Each picture shows what its scenario step says.** The dialog is open after "Click New project"; the typed text is in the field; the result is visible after the last step.
- **The outlines sit on the right things.** Blue on the element acted on, dashed green on what was waited for. An outline on a different button means the target matched the wrong element. Each picture is taken *after* its step, so an element the step removed (a Create button whose dialog closed) has no outline; that's expected.
- **Nothing unwanted on camera:** cookie banners and welcome pop-ups (close them in `setup`, which isn't filmed; `"optional": true` for one that only shows sometimes), dev-tools badges, error toasts, "font substituted" notices, real personal data, half-loaded images or spinners in the first or last picture. If something is there, find a way around it (a URL that skips it, waiting for it to go) or tell the user.
- **The first picture is a clear starting point** and **the last shows the result** plainly, not covered by the cursor or a toast. The app's own success toast after the action is fine and part of the story ("Moodboard created"); see [pacing](pacing.md) for when to wait for it to go.
- **On a phone, each picture is the phone as the video will show it:** Safari's bar open or folded, the keyboard up while a field has the focus, the colours above and below the page. The field being typed into stands above the keyboard.
- **The cursor shape makes sense** for what's under it *after* the step: a text cursor in a field it typed into; an arrow where a click opened something over the button or removed it, which is expected. An arrow on a button that's still plainly there and clickable means the page doesn't mark it as clickable; worth a mention, not a fix. Skip this when the scenario asked for no cursor, or no finger on a phone: none is drawn.

## 2. Finished video (before delivering)

Read the report from `take run` and open `out/<name>.contact.jpg`. The report ends with the script as recorded: lengths the user set should match.

- **Every check passes** (✓). A ✗ is fixed and recorded again, never delivered. A ⚠ is looked at: fix it, or tell the user why it's harmless.
- **Motion never stalls** (`smoothness` line). A doubled frame is usually the site's own (content that vanishes in one frame, a picture popping in, a video in the page) and comes back at the same moment on every recording: deliver, and tell the user what it is. Record again, once, only when it looks like a recording glitch.
- **The page doesn't flash.** After `⚠ the page loaded itself again …`, look at that moment. If it flashes, load the page once in `setup` with a `wait` for what the finished page shows, then record again.
- **Each step looks like its rehearsal** (`rehearsal` line). A ⚠ there puts the rehearsal picture next to the video frame on the contact sheet: a panel, menu or map missing from the video is a broken recording, so record again and, if it repeats, tell the user; live content that changed (a rotating banner, a new headline) is fine. This check sees large areas only: also look at the frames yourself.
- **The video opens on a finished page** (`opening` line). A ⚠ there means parts of the first picture were empty and filled in by themselves: name what the finished page shows in `ready` and record again.
- **The frames along the top tell the story** in order, with no surprise screens (an error page, a login wall, an empty state).
- **Nothing is cut off:** animations finish before the next step; toasts are readable.
- **The cursor stays off the words** (`cursor` line). A ⚠ names the moments and the contact sheet shows those frames: the arrow sitting on a label. The closing hold already moves it onto empty page; an earlier step still shows where the click landed.
- **On a phone, look at the enlarged top and bottom** after each step:
  - The clock, signal and battery can be read on what is behind them (`clock` line).
  - The strip behind the clock and the one under Safari's bar have the colour the page gave them (`strips` line). A ✗ on either line is a drawing error in Take, not in the page: run `take compose` once more, then `take check`; if it repeats, tell the user and don't deliver.
  - A strip may keep the colour of a drawer that has just slid away, or stay the page's colour next to an open narrow drawer. iPhone Safari does the same.
  - Text that scrolls up behind the clock is softly blurred, never sharp.
  - Safari's bar is a full bar at rest, and a small pill after a scroll down, at the end of the page too. With the keyboard up only the pill shows, above it.
- **The end:** with a loop, the loop seam strip shows the last frames easing into the first; without, the last frame is the result.
- **Length** is in the 8–20 s range for a 3–7 step scenario. Much longer usually means a step is waiting too long; look at the stillness line.
