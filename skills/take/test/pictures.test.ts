import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { record } from '../src/drivers/web/record.ts';
import { mediaTool } from '../src/media-tools.ts';
import { servePage, validTake } from './fixtures.ts';

const RGB = [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]];
const COLORS = RGB.length;
const HELD_FRAMES = 6;

let tmp: string;
let gif: Buffer;
let png: Buffer;
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-pictures-'));
  const channel = (c: number) => RGB.map((color, n) => `${color[c]}*eq(N,${n})`).join('+');
  const source = `nullsrc=s=40x40:r=10:d=${COLORS / 10},format=gbrp,geq=r='${channel(0)}':g='${channel(1)}':b='${channel(2)}'`;
  const make = (file: string, extra: string[]) => {
    execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-y', '-f', 'lavfi', '-i', source, ...extra, path.join(tmp, file)]);
    return fs.readFileSync(path.join(tmp, file));
  };
  gif = make('colors.gif', ['-loop', '0']);
  png = make('colors.apng', ['-plays', '1']);
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const SPOTS = { image: [20, 20], background: [70, 20], inline: [120, 20], once: [170, 20], sharp: [215, 10], beside: [250, 20] } as const;

function colorsOf(file: string): Record<keyof typeof SPOTS, number> {
  const width = 300;
  const rgb = execFileSync(mediaTool('ffmpeg'), ['-v', 'error', '-i', file, '-vf', `crop=${width}:40:0:0`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const at = ([x, y]: readonly [number, number]) => RGB.findIndex((color) => color.every((v, c) => Math.abs(v - rgb[(y * width + x) * 3 + c]) < 60));
  return Object.fromEntries(Object.entries(SPOTS).map(([name, spot]) => [name, at(spot)])) as Record<keyof typeof SPOTS, number>;
}

test('animated pictures play at their own speed: images, backgrounds, pictures written into the page and one that plays once', async () => {
  const box = 'position:absolute;top:0';
  const page = `<!doctype html><style nonce="ok">body { margin: 0; background: #000 } #back { background: url(/colors.gif) }</style>
    <img src="/moved.gif" style="${box};left:0"><div id="back" style="${box};left:50px;width:40px;height:40px"></div>
    <img src="data:image/gif;base64,${gif.toString('base64')}" style="${box};left:100px"><img src="/colors.png" style="${box};left:150px">
    <img srcset="/sharp.gif 2x" style="${box};left:200px"><div style="${box};left:230px;width:40px;height:40px;background:lime"></div>`;
  const site = await servePage((req, res) => {
    if (req.url === '/moved.gif') return void res.writeHead(302, { location: '/other.gif' }).end();
    if (req.url?.endsWith('.gif')) return void res.writeHead(200, { 'content-type': 'image/gif' }).end(gif);
    if (req.url === '/colors.png') return void res.writeHead(200, { 'content-type': 'image/png' }).end(png);
    res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'" }).end(page.replaceAll(' nonce="ok"', ''));
  });
  try {
    const out = path.join(tmp, 'take');
    const { capture, events } = await record(validTake({ version: 0, title: 'Pictures', target: { kind: 'web', url: site.url, viewport: [640, 400], scale: 1 }, steps: [{ do: 'hold', ms: 1000 }], loop: 'none', cursor: false }), { mode: 'studio', out });
    const seen = capture.frames.map((file) => colorsOf(path.join(out, file)));
    for (const name of ['image', 'background', 'inline', 'sharp'] as const) {
      const colors = seen.map((frame) => frame[name]);
      const first = colors.findIndex((color, i) => i > 0 && color !== colors[i - 1]);
      assert.ok(first <= HELD_FRAMES, `${name}: ${colors.join('')}`);
      const due = colors.map((_, i) => (colors[first] + Math.floor((i - first) / HELD_FRAMES) + COLORS) % COLORS);
      assert.deepEqual(colors, due, `${name} changes every ${HELD_FRAMES} frames`);
    }
    assert.ok(seen.every((frame) => frame.once === COLORS - 1), 'one that plays once has ended on its last picture');
    assert.ok(seen.every((frame) => frame.beside === 1));
    assert.ok(events.videos?.[0][1].some((area) => area.x === 0 && area.width === 40), 'the check knows where pictures move');
    assert.ok(events.videos?.[0][1].some((area) => area.x === 200 && area.width === 20), 'a sharper picture keeps its size');
  } finally {
    await site.close();
  }
});

test('a GIF that can\'t be read is named, and one invisible pixel is not', async () => {
  const pixel = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
  const site = await servePage((req, res) => {
    if (req.url?.endsWith('.gif')) return void res.writeHead(200, { 'content-type': 'image/gif' }).end(req.url === '/pixel.gif' ? pixel : gif.subarray(0, gif.length - 60));
    res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><img src="/pixel.gif"><img src="/broken.gif">');
  });
  try {
    const { warnings } = await record(validTake({ version: 0, title: 'Broken', target: { kind: 'web', url: site.url, viewport: [640, 400], scale: 1 }, steps: [{ do: 'hold', ms: 100 }], loop: 'none', cursor: false }), { mode: 'studio', out: path.join(tmp, 'broken') });
    assert.equal(warnings.length, 1, warnings.join());
    assert.match(warnings[0], /can't read an animated picture \(http.*broken\.gif\)/);
  } finally {
    await site.close();
  }
});

test('a GIF starts again on a new page, and one the site refuses to let Take step through is named', async () => {
  const site = await servePage((req, res) => {
    if (req.url === '/colors.gif') return void res.writeHead(200, { 'content-type': 'image/gif' }).end(gif);
    const blob = "fetch('/colors.gif').then((r) => r.blob()).then((b) => { const img = new Image(); img.src = URL.createObjectURL(b); img.style.cssText = 'position:absolute;top:0;left:50px'; document.body.append(img); })";
    res.writeHead(200, { 'content-type': 'text/html', 'content-security-policy': "img-src 'self' blob:" }).end(`<!doctype html><body style="margin:0"><img src="/colors.gif"><a href="/next" style="position:absolute;top:100px">Next</a><script>${req.url === '/next' ? '' : blob}</script>`);
  });
  try {
    const out = path.join(tmp, 'again');
    const { capture, events, warnings } = await record(validTake({ version: 0, title: 'Again', target: { kind: 'web', url: site.url, viewport: [640, 400], scale: 1 }, steps: [{ do: 'click', target: { role: 'link', name: 'Next' } }, { do: 'hold', ms: 1000 }], loop: 'none', cursor: false }), { mode: 'studio', out });
    assert.equal(warnings.length, 1, 'the GIF of the page before is not missed on the next one');
    const opened = events.urls!.at(-1)![0];
    const colors = capture.frames.slice(opened).map((file) => colorsOf(path.join(out, file)).image);
    assert.deepEqual(colors.slice(1, HELD_FRAMES), Array(HELD_FRAMES - 1).fill(0), colors.join(''));
    assert.ok(warnings.some((w) => /step through an animated picture \(blob:/.test(w)), warnings.join());
  } finally {
    await site.close();
  }
});
