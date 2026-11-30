# Take

Describe a demo video in plain words. Take plays it in your real web app and gives you a finished video.

You write a few lines: the app's address and the steps (click "New project", type "Moodboard", click "Create"). Your AI agent tries the steps in the app, shows you a storyboard with one picture per step, and after you say yes, Take records it. The result is a finished video, ready for a landing page or a release note.

![A Take video: a click on New project, a name typed in, the new card appears](assets/demo.gif)

## Features

- **Real app, real frames.** Every frame comes from the browser itself, one at a time at 60 fps, so nothing stutters, however busy the page is.
- **Finished look.** A browser window with your product's address, a soft background and shadow (light or dark, matching your site, or your pick), a smooth cursor that presses on every click, and a text caret while typing. You can also film just the page, one component, or the site in an iPhone.
- **Seamless loop.** The video ends by fading back into its first frame.
- **Easy to change.** "Type slower", "no loop", "show the result longer", "the app changed, record it again". Ask in chat; the scenario stays in your project.
- Videos on the page record at their true speed.
- Cookie banners and welcome pop-ups are closed before filming. A video ad can be skipped so the recording starts on the real video.
- Desktop and mobile. On desktop, the site is shown in a macOS Safari window. On a phone, it is shown in an iPhone with Safari's bar and keyboard.
- You can film only a component, or just the page with no browser window.
- Light and dark themes, matching the site or your pick.
- You can record with no cursor.
- The cursor moves like a person's, with the behaviour of the macOS cursor.

## Install

You need **macOS or Linux** and **[Node.js](https://nodejs.org) 24 or newer**. Take uses your **Google Chrome** and your **ffmpeg** if you have them, so the first use downloads almost nothing. Without them, it downloads Chromium (about 200 MB) and ffmpeg (about 45 MB) once. If anything else is missing, it tells you what to install.

```bash
npx skills add 23grach/take
```

### Claude Code

In your terminal:

```bash
claude plugin marketplace add 23grach/take
```

```bash
claude plugin install take@take
```

Or, inside a Claude Code session: `/plugin install take --marketplace 23grach/take`. This works the same in the terminal, the Claude desktop app's Code tab and the IDE extensions.

Before a recording, Take runs the update itself. You can still update by hand:

```bash
claude plugin update take@take
```

### Cursor

Open **Customize** in the sidebar, add a plugin **From GitHub Repository**, paste `https://github.com/23grach/take`, and install **Take**.

Or copy the folder [`skills/take`](skills/take) (`SKILL.md` and `references/`) to where your agent looks for skills (for example `~/.agents/skills/take`).

### Updates

Before each recording, Take checks GitHub for a newer version. If you installed it with `npx skills add`, Take runs `npx skills update take -g -y`. If you installed the Claude Code plugin, Take runs `claude plugin update take@take`. The recording already in progress keeps the version it started with. The new version is used the next time you record. If you installed the Cursor plugin from Cursor's plugin UI, Take does not update itself. It prints the new version and asks you to update Take in Cursor. If the check cannot reach GitHub, recording continues as usual. To turn the check off, set `TAKE_NO_UPDATE=1` or pass `--no-update`.

## How to use

Open your project and ask your agent:

> Make a demo video of our app at http://localhost:3000: click "New project", type "Moodboard" into Name, click "Create", and show the new card.

The agent plays the steps in the app and shows you a storyboard, then waits for you to press Record. Take plays the steps again at a person's pace and records the video. You can also write the scenario in a file, which is handy for longer videos.

For each video you can choose:

- The frame: a browser window (2560×1440), just the page with no window or background (1920×1080), one component on white or black (1920×1080), or the site in an iPhone (2560×1440)
- Light or dark mode, with a matching background (light grey or dark navy), or no background if you film just the page
- Loop or not (by default the end dissolves back into the start)
- Typing speed: slowly or quickly
- How long the result is shown (2 s by default; ask to show it longer)
- Size: desktop or phone. Other sizes aren't supported.

Videos are 60 fps. A take with no clicks, hovers, drags, scrolls or typing shows no cursor.

To film a signed-in app, Take opens a browser window where you sign in yourself, then remembers that login for later videos. Take never sees or types your password.

## How it works

The agent writes the exact steps, and a script performs them. Take freezes the page's clock and steps it one frame at a time while recording from the browser, and logs the cursor and clicks. A few frames behind, the window and cursor are drawn from that log to make the video. The agent isn't involved during recording, so the video is exactly what you approved.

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
