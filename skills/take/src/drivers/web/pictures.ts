import type { CDPSession, Page, Response } from 'playwright-core';
import type { Box } from './events.ts';
import { acrossReload } from './new-document.ts';
import { watchOf } from './page-watch.ts';
import { withHelpers } from './page-function.ts';
import { rootsIn } from './roots.ts';

interface Animated {
  id: number;
  ends: number[];
  plays: number;
  elapsed?: number;
  inline: boolean;
  drawn: Map<number, Promise<string>>;
}

interface Watched {
  animated: Map<string, Animated>;
  reading: Set<Promise<void>>;
  drawn(id: number, frame: number): Promise<string>;
}

interface Shown {
  url: string;
  now: string;
  next: string;
}

const MARK = 'take-frame';
const READ_MS = 3000;
const SHORTEST_MS = 10;
const USUAL_MS = 100;
const ANIMATES = /^image\/(gif|webp|a?png|avif)$/;
const FRAME_URL = new RegExp(`${MARK}=(\\d+)-(\\d+)$`);
const ONE_PIXEL = Buffer.from([1, 0, 1, 0]);
const DECODER = 'https://take.invalid/';

function typeIn(bytes: Buffer): string | undefined {
  const start = bytes.subarray(0, 12).toString('latin1');
  if (start.startsWith('GIF8')) return 'image/gif';
  if (start.startsWith('\x89PNG')) return 'image/png';
  if (start.startsWith('RIFF') && start.endsWith('WEBP')) return 'image/webp';
  return start.slice(4).startsWith('ftypavi') ? 'image/avif' : undefined;
}

const moves = (type: string, bytes: Buffer) =>
  (type === 'image/gif' && !ONE_PIXEL.equals(bytes.subarray(6, 10))) ||
  (type === 'image/webp' && bytes.subarray(0, 64).includes('ANIM')) ||
  (type === 'image/png' && bytes.subarray(0, 4096).includes('acTL')) ||
  (type === 'image/avif' && bytes.subarray(0, 64).includes('avis'));

function reportInlinePictures(): void {
  document.addEventListener('load', (e) => {
    const img = e.target;
    if (img instanceof HTMLImageElement && /^data:image\/(gif|webp|a?png|avif)[;,]/.test(img.currentSrc)) void (globalThis as unknown as { __takePicture: (url: string) => void }).__takePicture(img.currentSrc);
  }, true);
}

async function openPicture({ data, type, id }: { data: string; type: string; id: number }) {
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const decoder = new ImageDecoder({ data: bytes, type });
  await decoder.tracks.ready;
  await decoder.completed;
  const track = decoder.tracks.selectedTrack!;
  const lengths: number[] = [];
  for (let i = 0; i < track.frameCount; i++) {
    const { image } = await decoder.decode({ frameIndex: i });
    lengths.push((image.duration ?? 0) / 1000);
    image.close();
  }
  ((globalThis as unknown as { decoders: Map<number, ImageDecoder> }).decoders ??= new Map()).set(id, decoder);
  return { lengths, plays: Number.isFinite(track.repetitionCount) ? track.repetitionCount + 1 : 0 };
}

async function drawPicture({ id, frame }: { id: number; frame: number }) {
  const { image } = await (globalThis as unknown as { decoders: Map<number, ImageDecoder> }).decoders.get(id)!.decode({ frameIndex: frame });
  const canvas = new OffscreenCanvas(image.displayWidth, image.displayHeight);
  canvas.getContext('2d')!.drawImage(image, 0, 0);
  image.close();
  const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/png' })).arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(text);
}

type Behind = HTMLElement & { __takeBackground?: { own: [string, string]; set: string } };

async function showPictures(list: Shown[], roots: (Document | ShadowRoot)[]) {
  const w = globalThis as unknown as { __takePictures?: Map<string, HTMLImageElement>; __takeBehind?: { tick: number; found: Map<string, Behind[]> } };
  const newPage = !w.__takePictures;
  const kept = (w.__takePictures ??= new Map());
  const wanted = new Set(list.flatMap(({ now, next }) => [now, next]));
  for (const url of kept.keys()) if (!wanted.has(url)) kept.delete(url);
  for (const url of wanted)
    if (!kept.has(url)) {
      const img = new Image();
      img.src = url;
      kept.set(url, img);
    }
  const behind = (w.__takeBehind ??= { tick: 0, found: new Map<string, Behind[]>() });
  const images = roots.flatMap((root) => [...root.querySelectorAll('img')]) as (HTMLImageElement & { __take?: { density: number; content?: string } })[];
  const whole = (url: string) => url.split('#')[0];
  const seen: string[] = [];
  const failed: string[] = [];
  const boxes: Box[] = [];
  const show = (el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    if (r.width && r.height && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) boxes.push({ x: r.x, y: r.y, width: r.width, height: r.height });
  };
  const look = behind.tick++ % 10 === 0;
  const ownBackground = (el: Behind) => {
    const ours = el.__takeBackground;
    if (ours && el.style.getPropertyValue('background-image') === ours.set) el.style.setProperty('background-image', ...ours.own);
    delete el.__takeBackground;
    return getComputedStyle(el).backgroundImage;
  };
  for (const { url, now } of list) {
    const picture = kept.get(now)!;
    const inPlace = images.filter((img) => img.complete && whole(img.currentSrc) === url);
    if (!(await picture.decode().then(() => true, () => false))) {
      if (inPlace.length) failed.push(url);
      continue;
    }
    for (const img of inPlace) {
      img.__take ??= { density: picture.naturalWidth / (img.naturalWidth || picture.naturalWidth) };
      const content = `image-set(url(${JSON.stringify(now)}) ${img.__take.density}dppx)`;
      if (img.__take.content !== content) img.style.setProperty('content', content, 'important');
      img.__take.content = content;
      show(img);
    }
    if (look && !inPlace.length) behind.found.set(url, roots.flatMap((root) => [...root.querySelectorAll<Behind>('*')].filter((el) => ownBackground(el).includes(JSON.stringify(url)))));
    const areas = inPlace.length ? [] : (behind.found.get(url) ?? []).filter((el: Behind) => {
      const own = ownBackground(el);
      if (!own.includes(JSON.stringify(url))) return false;
      const held: [string, string] = [el.style.getPropertyValue('background-image'), el.style.getPropertyPriority('background-image')];
      el.style.setProperty('background-image', own.replaceAll(JSON.stringify(url), JSON.stringify(now)), 'important');
      el.__takeBackground = { own: held, set: el.style.getPropertyValue('background-image') };
      show(el);
      return true;
    });
    if (inPlace.length || areas.length) seen.push(url);
  }
  for (const img of images) {
    if (!img.__take || list.some(({ url }) => whole(img.currentSrc) === url)) continue;
    img.style.removeProperty('content');
    delete img.__take;
  }
  return { newPage, seen, failed, boxes };
}

const watched = new WeakMap<Page, Watched>();

function askedFor(response: Response): string {
  let request = response.request();
  for (let before = request.redirectedFrom(); before; before = before.redirectedFrom()) request = before;
  return request.url().split('#')[0];
}

function frameAt({ ends, plays }: Animated, elapsed: number): number {
  const length = ends.at(-1)!;
  const at = elapsed + 1e-6;
  if (plays && at >= length * plays) return ends.length - 1;
  return ends.findIndex((end) => at % length < end);
}

async function source(url: string, picture: Animated, frame: number, drawn: Watched['drawn']): Promise<string> {
  if (!picture.inline) return `${url}${url.includes('?') ? '&' : '?'}${MARK}=${picture.id}-${frame}`;
  if (!picture.drawn.has(frame)) picture.drawn.set(frame, drawn(picture.id, frame).then((data) => `data:image/png;base64,${data}`));
  return picture.drawn.get(frame)!;
}

const showAll = withHelpers((list: Shown[]) => showPictures(list, rootsIn(document)), showPictures, rootsIn);

export async function stepPictures(page: Page, ms: number): Promise<Box[]> {
  const seen = watched.get(page);
  if (!seen) return [];
  const { animated, reading, drawn } = seen;
  if (reading.size) await Promise.race([Promise.all(reading), new Promise((r) => setTimeout(r, READ_MS))]);
  if (!animated.size) return [];
  const list: Shown[] = await Promise.all([...animated].map(async ([url, picture]) => {
    if (picture.elapsed !== undefined) picture.elapsed += ms;
    const frame = frameAt(picture, picture.elapsed ?? 0);
    return { url, now: await source(url, picture, frame, drawn), next: await source(url, picture, (frame + 1) % picture.ends.length, drawn) };
  }));
  const shown = await acrossReload(page, () => page.evaluate(showAll, list));
  if (shown.newPage) for (const picture of animated.values()) picture.elapsed = undefined;
  for (const url of shown.seen) animated.get(url)!.elapsed ??= 0;
  for (const url of shown.failed) {
    animated.delete(url);
    watchOf(page).notes.push(`the page doesn't let Take step through an animated picture (${url.slice(0, 100)}), so it may play too fast: look at that part of the video`);
  }
  return shown.boxes.map((b) => ({ x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) }));
}

export async function watchPictures(page: Page, cdp: CDPSession): Promise<void> {
  const animated: Watched['animated'] = new Map();
  const reading: Watched['reading'] = new Set();
  let opening: Promise<Page> | undefined;
  let intercepting: Promise<unknown> | undefined;
  let count = 0;
  const decoder = () => (opening ??= (async () => {
    const context = await page.context().browser()!.newContext();
    await context.route('**', (route) => route.fulfill({ contentType: 'text/html', body: '' }));
    const blank = await context.newPage();
    await blank.goto(DECODER);
    return blank;
  })());
  const drawn = async (id: number, frame: number) => (await decoder()).evaluate(drawPicture, { id, frame });
  watched.set(page, { animated, reading, drawn });
  const add = async (url: string, bytes: Buffer) => {
    const type = typeIn(bytes);
    if (animated.has(url) || !type || !moves(type, bytes)) return;
    const id = count++;
    const opened = await (await decoder()).evaluate(openPicture, { data: bytes.toString('base64'), type, id }).catch(() => null);
    if (!opened?.lengths.length) return void watchOf(page).notes.push(`Take can't read an animated picture (${url.slice(0, 100)}), so it may play too fast: look at that part of the video`);
    const { lengths, plays } = opened;
    if (lengths.length < 2) return;
    let end = 0;
    const inline = !/^https?:/.test(url) || (await page.evaluate(() => !!navigator.serviceWorker?.controller));
    if (!inline) await (intercepting ??= cdp.send('Fetch.enable', { patterns: [{ urlPattern: `*${MARK}=*` }] }));
    animated.set(url, { id, plays, inline, drawn: new Map(), ends: lengths.map((ms) => (end += ms <= SHORTEST_MS ? USUAL_MS : ms)) });
  };
  const read = (work: Promise<void>) => {
    const done = work.catch(() => {});
    reading.add(done);
    void done.then(() => reading.delete(done));
  };
  cdp.on('Fetch.requestPaused', async ({ requestId, request }) => {
    const [, id, frame] = FRAME_URL.exec(request.url) ?? [];
    const body = id && (await drawn(+id, +frame).catch(() => undefined));
    await (body
      ? cdp.send('Fetch.fulfillRequest', { requestId, responseCode: 200, body, responseHeaders: [{ name: 'content-type', value: 'image/png' }, { name: 'cross-origin-resource-policy', value: 'cross-origin' }] })
      : cdp.send('Fetch.continueRequest', { requestId })
    ).catch(() => {});
  });
  page.on('response', (response) => {
    const type = response.headers()['content-type']?.split(';')[0].trim().toLowerCase() ?? '';
    if (!ANIMATES.test(type) || !response.ok() || FRAME_URL.test(response.url())) return;
    read(response.body().then((bytes) => add(askedFor(response), bytes)));
  });
  await page.context().exposeBinding('__takePicture', (_, url: string) => {
    const [head, data] = [url.slice(5, url.indexOf(',')), url.slice(url.indexOf(',') + 1)];
    read(add(url, head.endsWith(';base64') ? Buffer.from(data, 'base64') : Buffer.from(decodeURIComponent(data), 'latin1')));
  });
  await page.context().addInitScript(reportInlinePictures);
}
