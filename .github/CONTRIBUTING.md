# Contributing

Bug reports and ideas are welcome. Use the [issue forms](https://github.com/23grach/take/issues/new/choose), and paste the output of `take doctor` with a bug report.

## Changing the code

The tool lives in [`skills/take`](../skills/take). Run every `npm` and `node` command from there:

```bash
cd skills/take
npm install
npm test
```

[`AGENTS.md`](../AGENTS.md) has the rules a change has to follow: the repo layout, what "done" means, the output format and the commit style. Coding agents read the same file, so a change made with one follows the same rules.

If a change affects the video, render a short clip and look at its contact sheet with `take check <video.mp4>` before opening a pull request.
