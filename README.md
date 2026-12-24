# Take

Describe a demo video in plain words. Take plays it in your real web app and gives you a finished video.

You write a few lines: the app's address and the steps (click "New project", type "Moodboard", click "Create"). Your AI agent tries the steps in the app, then Take records them. You get a finished video, ready for a landing page or a release note.

https://github.com/user-attachments/assets/24e638ea-0fe2-4974-9e82-72ded24a3ccb

## Features

- **Real app, real frames.** Every frame comes from the browser itself, one at a time at 60 fps, so nothing stutters, however busy the page is.
- **Finished look.** A browser window with your product's address, a soft background and shadow, a cursor that moves like a person's and presses on every click, and a text caret while typing. You can also record with no cursor.
- **Desktop and phone.** On desktop, the site is shown in a macOS Safari window. On a phone, it is shown in an iPhone with Safari's bars and keyboard. On either, you can also film just the page, or one component.
- **Light and dark.** Matching your site, or your pick.
- **Seamless loop.** The video ends by fading back into its first frame.
- **Easy to change.** "Type slower", "no loop", "show the result longer", "the app changed, record it again". Ask in chat; the steps stay in your project.
- **Always up to date.** When you record, Take checks GitHub for a newer version. If there is one, it updates itself after the recording. The Cursor plugin and a copy you made by hand can't update themselves, so Take tells you when a new version is out and what to do. To turn the check off, set `TAKE_NO_UPDATE=1` or pass `--no-update`.
- Videos on the page record at their true speed.
- Your agent closes cookie banners and welcome pop-ups, fills in a form or changes a setting before filming starts, so the video opens where your story does. A video ad can be skipped so the recording starts on the real video.
- **Checked before you see it.** Every video is compared with the rehearsal and with what was recorded. If something is off, the report names the moment.

## Install

You need **macOS or Linux** and **[Node.js](https://nodejs.org) 24 or newer**. Take uses your **Google Chrome** and your **ffmpeg** if you have them, so the first use downloads almost nothing. Without them, it downloads Chromium (about 200 MB) and ffmpeg (about 45 MB) once. It also downloads its own ffmpeg when yours is older than 5.1 or can't make H.264 video. If anything else is missing, it tells you what to install.

```bash
npx skills add 23grach/take
```

This adds Take to the project you are in. Add `-g` to have it in every project.

### Claude Code

In your terminal:

```bash
claude plugin marketplace add 23grach/take
```

```bash
claude plugin install take@take
```

Or, inside a Claude Code session: `/plugin install take --marketplace 23grach/take`. This works the same in the terminal, the Claude desktop app's Code tab and the IDE extensions.

After a recording, Take runs the update itself. This needs the `claude` command: with only the desktop app, Take tells you how to get it. You can still update by hand:

```bash
claude plugin update take@take
```

### Cursor

Open **Customize** in the sidebar, add a plugin **From GitHub Repository**, paste `https://github.com/23grach/take`, and install **Take**.

Or copy the whole folder [`skills/take`](skills/take) to where your agent looks for skills (for example `~/.agents/skills/take`).

## How to use

Open your project and ask your agent:

> Make a demo video of our app at http://localhost:3000: click "New project", type "Moodboard" into Name, click "Create", and show the new card.

The agent rehearses the steps in the app, then Take plays them again at a person's pace, records the video and checks it. You get two files and no folders:

- `takes/create-project.mp4`, the video.
- `takes/create-project.json`, its steps. Ask for a change, or to record it again when the app changes, and the agent uses this file.

Take works in a hidden folder next to them (`takes/.take`) and empties it once the video passes its checks. Only the latest video's contact sheet stays there. A new recording replaces the video only after it passes too.

The best videos show one idea in 3–7 steps and end on a visible result.

For each video you can choose:

- The look:
  - Desktop: the site in a Safari window, or just the page
  - Phone: the site in an iPhone with Safari's bars, or just the page, edge to edge, as a vertical video
  - One component on white or black, or on grey if it would vanish there
- The resolution, for any of these: 2560×1440, 1920×1080, 4K, vertical, square or your own
- Light or dark mode, with a matching background (light grey or dark navy), or no background if you film just the page
- Loop or not (by default the end dissolves back into the start)
- Typing speed: slowly or quickly
- How long the result is shown (2 s by default; ask to show it longer)

Videos are 60 fps. A take with no clicks, hovers, drags, scrolls or typing shows no cursor.

To film a signed-in app, Take opens a browser window where you sign in yourself, then remembers that login for later videos. Take never sees or types your password.

## What it can't film

Take films one page. A link that opens a new tab opens in the same page instead. A list of choices, a calendar, a file or print window that the browser draws itself isn't part of the page: if a step opens one, Take stops and says what to do instead. A "Delete this?" window from the browser can be answered OK, but it isn't shown. Menus and dialogs your app draws are fine.

If the app throws an error but goes on working, Take records it and tells you. If the app ends on an error screen or an empty page, Take stops.

## How it works

The agent writes the exact steps, and a script performs them. Take freezes the page's clock and steps it one frame at a time while recording from the browser, and logs the cursor and clicks. A few frames behind, the window and cursor are drawn from that log to make the video. The agent isn't involved during recording, so the video shows exactly the steps that were rehearsed.

## Tech stack

- TypeScript, the language the tool is written in.
- Node.js 24 or newer, which runs the CLI.
- Playwright, which drives the browser.
- ffmpeg, which encodes the video.

## Development

```bash
cd skills/take
npm install
npm test
npm run demo
```

[CONTRIBUTING.md](.github/CONTRIBUTING.md) has how to report a bug and what a change has to pass. Security problems go through [SECURITY.md](.github/SECURITY.md).

## License

[MIT](LICENSE)
