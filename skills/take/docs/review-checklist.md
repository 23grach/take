# Review checklist

What to check yourself before handing a video over. Fix what the take can fix; mention what it can't.

## 1. Storyboard, after a rehearsal

- **Each picture shows what was asked for.** The dialog is open after "Click New project", the typed text is in the field, the result is visible at the end.
- **The outlines sit on the right things.** Blue is the element acted on, dashed green what was waited for. Each picture is taken *after* its step, so an element the step removed has no outline.
- **Nothing unwanted on camera:** cookie banners, country bars, chat buttons (the probe names them with the `setup` step that closes them) and welcome pop-ups (close them in `setup`), dev-tools badges, error toasts, personal data, half-loaded images or spinners in the first or last picture.
- **The first picture is a clear starting point, and the last shows the result**, not covered by the cursor or a toast that would fade into the loop.
- **On a phone,** the field being typed into stands above the keyboard.

## 2. Finished video

Open the contact sheet and read the report. A ✗ is fixed and recorded again, never handed over. A ⚠ is looked at: fix it, or tell the user why it's harmless.

- `smoothness`: a doubled frame is usually the site's own (a picture popping in, content that vanishes in one frame) and comes back at the same moment every time. Record again, once, only when it looks like a glitch.
- `⚠ the page loaded itself again …`: look at that moment. If it flashes, load the page once in `setup` with a `wait` for what the finished page shows, then record again.
- `rehearsal`: for a step that looks different, the contact sheet puts the rehearsal picture next to the video frame. A panel, a menu or a map missing from the video is a broken recording: record again and, if it repeats, tell the user. Live content that changed is fine.
- `on top`: a cookie window, a country bar or a chat button is in the video. Add the `setup` step it names and record again. If nothing closes it, tell the user it's there.
- `opening`: name what the finished page shows in `ready` and record again.
- `cursor`: the arrow sits on a label at those moments. The step before shows where the click landed; the closing hold already moves it away, unless it holds something open there, such as a tooltip.
- `stillness`: a long still stretch usually means a step waits too long.
- `strips`, `clock` (phone): a ✗ is a drawing error in Take, not in the page. Record again; if it repeats, tell the user and don't hand it over. A ⚠ on `strips` means the page behind the clock is older than the page under it: look there, and do what it says.

The pictures along the top tell the story in order, with no surprise screens, nothing cut off, and the result at the end. On a phone, a strip above or below the page may keep the colour of a header or tab bar that slid away while scrolling, and text that scrolls up behind the clock is blurred: iPhone Safari does the same.
