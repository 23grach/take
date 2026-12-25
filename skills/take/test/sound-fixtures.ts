import { before, after } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { run } from '../src/run.ts';
import type { EventLog } from '../src/drivers/web/events.ts';
import { ffmpegPath } from '../src/media-tools.ts';
import { servePage, type TestSite } from './fixtures.ts';

const page = `<!doctype html><body style="font:24px sans-serif">
<button id="later" onclick="setTimeout(() => state.textContent = 'later done', 1500)">Later</button> <button id="chime">Chime</button> <button id="tone">Tone</button> <button id="stream">Stream</button> <button id="busy">Busy</button>
<p id="state">loading</p><audio id="player"></audio>
<script>
  chime.onclick = () => new Audio('/chime.wav').play();
  let ctx;
  tone.onclick = () => {
    ctx ??= new AudioContext();
    const o = ctx.createOscillator();
    const offline = new OfflineAudioContext(1, 1, 48000) instanceof OfflineAudioContext;
    if (offline && ctx instanceof AudioContext && !(ctx instanceof OfflineAudioContext)) o.connect(ctx.destination);
    o.start(ctx.currentTime + 0.25);
    o.stop(ctx.currentTime + 0.45);
  };
  const source = new MediaSource();
  player.src = URL.createObjectURL(source);
  source.addEventListener('sourceopen', async () => {
    const buffer = source.addSourceBuffer('audio/webm; codecs="opus"');
    const bytes = new Uint8Array(await (await fetch('/stream.webm')).arrayBuffer());
    const n = Math.ceil(bytes.length / 3);
    for (let i = 0; i < 3; i++) {
      buffer.appendBuffer(bytes.subarray(i * n, (i + 1) * n));
      await new Promise((r) => buffer.addEventListener('updateend', r, { once: true }));
    }
    source.endOfStream();
    player.currentTime = 10;
    state.textContent = 'stream ready';
  });
  stream.onclick = () => player.play();
  busy.onclick = () => {
    player.play();
    const slow = new XMLHttpRequest();
    slow.open('GET', '/slow', false);
    slow.send();
  };
</script>`;

let tmp: string;
let server: TestSite;
let url: string;
before(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'take-sound-'));
  execFileSync(ffmpegPath(), ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=1000:d=0.2', '-ar', '48000', path.join(tmp, 'chime.wav')]);
  execFileSync(ffmpegPath(), ['-v', 'error', '-f', 'lavfi', '-i', 'sine=f=600:d=0.3', '-c:a', 'libopus', '-output_ts_offset', '10', path.join(tmp, 'stream.webm')]);
  const files: Record<string, string> = { '/chime.wav': 'audio/wav', '/stream.webm': 'audio/webm' };
  server = await servePage((req, res) => {
    const type = files[req.url ?? ''];
    if (type) res.writeHead(200, { 'content-type': type }).end(fs.readFileSync(path.join(tmp, req.url!)));
    else if (req.url === '/slow') setTimeout(() => res.writeHead(200).end(), 800);
    else res.writeHead(200, { 'content-type': 'text/html' }).end(page);
  });
  url = server.url;
});
after(() => {
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

export const click = (name: string) => ({ do: 'click', target: { role: 'button', name } });

export async function runTake(name: string, steps: unknown[], extra: Record<string, unknown> = {}) {
  const dir = path.join(tmp, name);
  fs.mkdirSync(dir);
  const file = path.join(dir, 'take.json');
  fs.writeFileSync(file, JSON.stringify({ version: 0, title: name, target: { kind: 'web', url, viewport: [640, 400], scale: 1 }, ready: { text: 'stream ready' }, loop: 'none', steps, ...extra }));
  const { video, capture } = await run(file, { keep: true });
  return { video, capture, events: JSON.parse(fs.readFileSync(path.join(capture, 'events.json'), 'utf8')) as EventLog };
}

export function streams(video: string): { type: string; codec: string }[] {
  const { stderr } = spawnSync(ffmpegPath(), ['-hide_banner', '-i', video], { encoding: 'utf8' });
  return [...stderr.matchAll(/Stream #\S+: (\w+): (\w+)/g)].map(([, type, codec]) => ({ type: type.toLowerCase(), codec }));
}

export function soundSeconds(video: string): number {
  const raw = execFileSync(ffmpegPath(), ['-v', 'error', '-i', video, '-vn', '-ac', '1', '-ar', '48000', '-f', 's16le', '-'], { maxBuffer: 2 ** 30 });
  return raw.length / 2 / 48000;
}

export function soundStarts(video: string, length: number): number[] {
  const r = spawnSync(ffmpegPath(), ['-hide_banner', '-i', video, '-af', 'silencedetect=n=-40dB:d=0.05', '-f', 'null', '-'], { encoding: 'utf8' });
  return [...r.stderr.matchAll(/silence_end: ([\d.]+)/g)].map((m) => +m[1]).filter((t) => t < length - 0.01);
}
