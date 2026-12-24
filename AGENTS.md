# Take

The tool lives in `skills/take/` (`SKILL.md`, `references/`, CLI, docs, tests, themes). Run every `npm` and `node` command from there. The repo root holds only the README, LICENSE, `CLAUDE.md` (which loads this file), `assets/` (the plugin icon), the Claude Code (`.claude-plugin/`) and Cursor (`.cursor-plugin/`) manifests, and CI.

## Done

- `npm test` runs the type check and every test. CI (`.github/workflows/test.yml`) runs the same steps.
- CI splits the test files across five Linux machines per Node version, balanced by `test/shard-seconds.json`. Two Macs run the same tests every night and when the workflow is started by hand: GitHub hands out few Macs, so don't add more, and don't make a release wait for them. A new test file needs its time there; `test/shards.test.ts` checks it.
- One file while you work: `node --test test/<name>.test.ts`.
- After a change that affects the video, render a short clip and look at its contact sheet (`take check <video.mp4>`) before calling it done.

## Rules

- No comments anywhere in code, tests, themes or CI. Names and structure explain the code; reasons go in the commit message. `test/rules.test.ts` enforces it.
- Never hide a failure. No retries, longer timeouts or skipped tests to make a check pass: a test that fails only sometimes has a bug, so find it.
- No dead code. `npm run typecheck` rejects unused locals and parameters; delete unused exports and fallbacks too. `test/rules.test.ts` catches exports no other file uses.
- Never use Playwright's built-in video (`recordVideo`, or `page.screencast` with `path`). Frames come from the browser engine through `src/drivers/web/capture.ts`. `test/rules.test.ts` checks it.
- Output stays H.264 MP4, constant 60 fps, yuv420p, `+faststart`.
- Keep captures and renders out of git. The README video is uploaded to GitHub, not committed.
- A release bumps `version` in `skills/take/package.json`, `.claude-plugin/plugin.json` and `.cursor-plugin/plugin.json` together; `test/rules.test.ts` checks they match. The release notes are the message of an annotated tag (`git tag -a v<version> -m "<notes>"`); pushing it runs the Linux tests and publishes the GitHub release with that message (`.github/workflows/release.yml`), so run `npm test` on a Mac before you tag.

## Commits

- A commit title is a short imperative under 65 characters, with no conventional-commit prefix (`feat:`, `fix:`, etc.) and no trailing period.
- A blank line follows, then one or two plain sentences on what changed in the code.
- Commits and pull requests carry no co-author trailers and no AI, Claude, or bot credits.
- Pull request titles and descriptions follow the same format.
