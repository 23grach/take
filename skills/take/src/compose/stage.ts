import fs from 'node:fs';
import path from 'node:path';
import type { CursorArt } from './cursor-art.ts';
import type { PhoneTheme } from './phone.ts';
import { blend, colorLuma, glassArt, glassOver, type GlassLook } from './glass.ts';
import type { Strip } from './phone-edges.ts';
import type { Appearance } from '../take/format.ts';
import type { FocusTokens } from '../drivers/web/focus.ts';
import type { Box } from '../drivers/web/events.ts';
import { escapeHtml } from '../escape-html.ts';

type Window = {
    radius: number;
    background: string;
    shadow: string;
    border: string;
    bar: { height: number; padding: [number, number]; background: string; divider: string; tintedDivider: string };
    dots: { size: number; gap: number; outlineWidth: number } & Record<WindowButton, { fill: string; outline: string }>;
    address: { show: boolean; share: number; minWidth: number; color: string; icon: string; font: string };
    toolbar: Toolbar;
};

type Frames = { frame: 'safari'; window: Window; glass: GlassLook } | { frame: 'plain'; window?: undefined; glass?: undefined };

export type Theme = Frames & {
  stage: { size: [number, number]; output: [number, number]; background: string; padding: number };
  cursor: { art?: 'system'; size: number; pressScale: number; morph: number; hideFade: number; shapes: Record<'arrow' | 'hand' | 'text', { file: string; hotspot: [number, number] }> };
  caret: { width: number; radius: number; blink: [second: number, opacity: number][] };
  loop: { frames: number };
  appearance: { frames: number };
  focus?: FocusTokens;
  phone?: PhoneTheme;
  dark?: Overrides<{ stage: Theme['stage']; window: Window; focus: FocusTokens }>;
};

interface Toolbar {
  height: number;
  navGap: number;
  pillGap: number;
  navButton: number;
  button: number;
  glyph: string;
  glyphOff: string;
  separator: string;
  icons: Record<ToolbarIcon, string>;
}

type ToolbarIcon = 'sidebar' | 'back' | 'forward' | 'pageMenu' | 'reload' | 'share' | 'newTab' | 'tabs';

type Overrides<T> = { [K in keyof T]?: T[K] extends unknown[] ? T[K] : T[K] extends object ? Overrides<T[K]> : T[K] };

function overlaid<T>(base: T, over: unknown): T {
  if (typeof over !== 'object' || over === null || Array.isArray(over)) return (over ?? base) as T;
  const out: Record<string, unknown> = { ...(base as Record<string, unknown>) };
  for (const [key, value] of Object.entries(over)) out[key] = overlaid(out[key], value);
  return out as T;
}

export const themeFor = (theme: Theme, appearance: Appearance): Theme => (appearance === 'dark' && theme.dark ? overlaid(theme, theme.dark) : theme);

type WindowButton = 'close' | 'minimize' | 'zoom';
const BUTTONS: WindowButton[] = ['close', 'minimize', 'zoom'];

export interface Layout {
  left: number;
  top: number;
  width: number;
  height: number;
  contentLeft: number;
  contentTop: number;
  k: number;
}

export function layout(theme: Theme, viewport: [number, number]): Layout {
  const [W, H] = theme.stage.size;
  const P = theme.stage.padding;
  const bar = theme.window?.bar.height ?? 0;
  const k = Math.min((W - 2 * P) / viewport[0], (H - 2 * P - bar) / viewport[1]);
  const width = Math.round(viewport[0] * k);
  const height = Math.round(viewport[1] * k) + bar;
  const left = Math.round((W - width) / 2);
  const top = Math.round((H - height) / 2);
  return { left, top, width, height, contentLeft: left, contentTop: top + bar, k: width / viewport[0] };
}

export function focusLayout(viewport: [number, number], region: Box, [W]: [number, number]): Layout {
  const k = W / region.width;
  const left = -region.x * k;
  const top = -region.y * k;
  return { left, top, width: viewport[0] * k, height: viewport[1] * k, contentLeft: left, contentTop: top, k };
}

export type StageCursor = Omit<CursorArt, 'size'> & { size?: [number, number] };

const LIGHT_LUMA = 127.5;

interface BarLook {
  tone: Appearance;
  colors: Record<string, string>;
}

export function barLook(theme: Theme, seen: Appearance, page: Strip | null): BarLook {
  const { bar } = themeFor(theme, seen).window!;
  const background = page ? blend(bar.background, page.color, page.opacity) : bar.background;
  const tone = colorLuma(background) >= LIGHT_LUMA ? 'light' : 'dark';
  const { toolbar, address, bar: tinted } = themeFor(theme, tone).window!;
  const glass = theme.glass![tone];
  return {
    tone,
    colors: {
      bar: background,
      divider: page ? blend(bar.divider, blend(background, tinted.tintedDivider, 1), page.opacity) : bar.divider,
      glyph: toolbar.glyph,
      'glyph-off': toolbar.glyphOff,
      separator: toolbar.separator,
      address: address.color,
      'address-icon': address.icon,
      'glass-shadow': glass.shadow,
      ...Object.fromEntries(glassOver(glass, background).map((color, i) => [`glass-${i}`, color])),
    },
  };
}

function barSpace({ dots, bar, toolbar, address }: Window, width: number) {
  const nav = bar.padding[0] + 3 * dots.size + 2 * dots.gap + toolbar.navGap + toolbar.button + toolbar.pillGap;
  const from = nav + 2 * toolbar.navButton + 1 + toolbar.pillGap;
  const to = width - bar.padding[1] - 3 * toolbar.button - toolbar.pillGap;
  const field = Math.max(address.minWidth, Math.round(address.share * width));
  const left = Math.round(Math.min(to - field, Math.max(from, (width - field) / 2)));
  return { field: { left, width: field }, narrowest: width - (to - from) + address.minWidth };
}

export function windowProblem(theme: Theme, viewport: [number, number]): string | undefined {
  if (!theme.window) return undefined;
  const { width, k } = layout(theme, viewport);
  const { narrowest } = barSpace(theme.window, width);
  if (width >= narrowest) return undefined;
  return `a page ${viewport.join('×')} is too narrow for a Mac window: at this height the toolbar needs a page at least ${Math.ceil(narrowest / k)} wide. Make target.viewport wider, film it as a phone ("device": "phone"), or use the "plain" theme`;
}

function barCss(win: Window, width: number): string {
  const { bar, dots, toolbar, address } = win;
  const { field } = barSpace(win, width);
  return `
  .bar { height: ${bar.height}px; background: var(--bar); box-sizing: border-box; display: flex; align-items: center; padding: 0 ${bar.padding[1]}px 0 ${bar.padding[0]}px; position: relative; }
  .bar::after { content: ""; position: absolute; left: 0; right: 0; bottom: 0; height: 1px; background: var(--divider); }
  .dot { width: ${dots.size}px; height: ${dots.size}px; border-radius: 50%; margin-right: ${dots.gap}px; }
${BUTTONS.map((b) => `  .dot.${b} { background: ${dots[b].fill}; box-shadow: inset 0 0 0 ${dots.outlineWidth}px ${dots[b].outline}; }`).join('\n')}
  .glass { position: relative; isolation: isolate; height: ${toolbar.height}px; border-radius: ${toolbar.height / 2}px; display: flex; align-items: center; color: var(--glyph); box-shadow: 0 6px 10px -3px var(--glass-shadow); }
  .glass-art { position: absolute; left: 0; top: 0; z-index: -1; display: none; }
  .bar.light .glass-art.light, .bar.dark .glass-art.dark { display: block; }
  .tool { width: ${toolbar.button}px; height: 100%; display: flex; align-items: center; justify-content: center; }
  .nav .tool { width: ${toolbar.navButton}px; }
  .tool.off { color: var(--glyph-off); }
  .icon { display: block; line-height: 0; font-style: normal; }
  .icon svg { display: block; }
  .separator { width: 1px; height: ${Math.round(toolbar.height * 0.55)}px; background: var(--separator); }
  .glass.sidebar { margin-left: ${toolbar.navGap - dots.gap}px; }
  .glass.nav { margin-left: ${toolbar.pillGap}px; }
  .glass.actions { margin-left: auto; }
  .glass.address { position: absolute; left: ${field.left}px; width: ${field.width}px; color: var(--address); font: ${address.font}; display: ${address.show ? 'flex' : 'none'}; justify-content: center; }
  .address-text { margin: 0 ${toolbar.height}px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .address .icon { position: absolute; top: 50%; transform: translateY(-50%); color: var(--address-icon); }
  .address .icon.page-menu { left: ${(toolbar.height - 12) / 2}px; }
  .address .icon.reload { right: ${(toolbar.height - 12) / 2}px; }`;
}

function barHtml(theme: Theme, look: string, seen: Appearance, width: number, themeDir: string, address: string): string {
  const win = theme.window!;
  const { button, navButton, height, icons } = win.toolbar;
  const { tone, colors } = barLook(theme, seen, null);
  const icon = (name: ToolbarIcon, kind = '') => `<i class="icon${kind}">${fs.readFileSync(path.join(themeDir, icons[name]), 'utf8').trim()}</i>`;
  const tool = (name: ToolbarIcon, off = '') => `<span class="tool ${name}${off}">${icon(name)}</span>`;
  const pill = (name: string, width: number, inner: string) => `<div class="glass ${name}">${(['light', 'dark'] as const)
    .map((t) => `<svg class="glass-art ${t}" width="${width}" height="${height}">${glassArt(theme.glass![t], `${look}-${name}-${t}`, width, height)}</svg>`).join('')}${inner}</div>`;
  const parts = [
    ...BUTTONS.map((b) => `<span class="dot ${b}"></span>`),
    pill('sidebar', button, tool('sidebar')),
    pill('nav', 2 * navButton + 1, `${tool('back', ' off')}<span class="separator"></span>${tool('forward', ' off')}`),
    pill('address', barSpace(win, width).field.width, `${icon('pageMenu', ' page-menu')}<span class="address-text">${escapeHtml(address)}</span>${icon('reload', ' reload')}`),
    pill('actions', 3 * button, `${tool('share')}${tool('newTab')}${tool('tabs')}`),
  ];
  return `<div class="bar ${tone}" style="${Object.entries(colors).map(([name, color]) => `--${name}: ${color}`).join('; ')}">${parts.join('')}</div>`;
}

function sceneCss(theme: Theme, win: Window, box: Layout): string {
  return `
  & { position: absolute; inset: 0; background: ${theme.stage.background}; }
  .window { position: absolute; left: ${box.left}px; top: ${box.top}px; width: ${box.width}px; height: ${box.height}px;
    border-radius: ${win.radius}px; box-shadow: ${win.shadow}; overflow: hidden; background: ${win.background}; }
  .window::after { content: ""; position: absolute; inset: 0; border-radius: inherit; border: ${win.border}; pointer-events: none; }${barCss(win, box.width)}
  .content { position: absolute; left: 0; top: ${win.bar.height}px; width: ${box.width}px; height: ${box.height - win.bar.height}px; overflow: hidden; }
  .content img { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .caret { position: absolute; left: 0; top: 0; display: none; }`;
}

interface Bare {
  size: [number, number];
  shows: Box;
  tinted?: true;
}

const fullView = (box: Layout): Box => ({ x: 0, y: 0, width: box.width / box.k, height: box.height / box.k });

function bareSceneCss(background: string, box: Layout, shows: Box): string {
  const px = (n: number) => `${Math.round(n * 1000) / 1000}px`;
  return `
  & { position: absolute; inset: 0; background: ${background}; overflow: hidden; }
  .window { position: absolute; left: ${px(box.left)}; top: ${px(box.top)}; width: ${px(box.width)}; height: ${px(box.height)}; }
  .content { position: absolute; inset: 0; }
  .content img { position: absolute; left: ${px(shows.x * box.k)}; top: ${px(shows.y * box.k)}; width: ${px(shows.width * box.k)}; height: ${px(shows.height * box.k)}; display: block; }
  .caret { position: absolute; left: 0; top: 0; display: none; }`;
}

const sceneHtml = (look: string, bar = '') => `<div class="scene ${look}">
  <div class="window">${bar}<div class="content"><img class="shot" alt=""><img class="fade" alt="" style="opacity: 0"><div class="caret"></div></div></div>
</div>`;

export function stageHtml(theme: Theme, address: string, box: Layout, cursors: Record<string, StageCursor>, themeDir: string, { start = 'light', dark }: { start?: Appearance; dark?: Theme } = {}, bare?: Bare): string {
  const { cursor } = theme;
  const looks: [string, Theme, Appearance][] = dark ? [['light', theme, 'light'], ['dark', dark, 'dark']] : [['only', theme, start]];
  const [W, H] = bare?.size ?? theme.stage.size;
  const css = (t: Theme) => (bare ? bareSceneCss(bare.tinted ? t.focus!.tinted : t.focus!.background, box, bare.shows) : t.window ? sceneCss(t, t.window, box) : bareSceneCss(t.stage.background, box, fullView(box)));
  const html = (look: string, t: Theme, seen: Appearance) => sceneHtml(look, bare || !t.window ? '' : barHtml(t, look, seen, box.width, themeDir, address));
  const keys = Object.keys(cursors);
  const face = (t: Theme, seen: Appearance) => {
    const w = t.window;
    if (w) return { fill: w.bar.background, ink: w.toolbar.glyph, edge: w.border };
    return seen === 'dark'
      ? { fill: '#1f1f1f', ink: '#ffffff', edge: '1px solid rgb(255 255 255 / 0.1)' }
      : { fill: '#f2f2f2', ink: '#1f1f1f', edge: '1px solid #e6e6e6' };
  };
  return `<!doctype html>
<meta charset="utf-8">
<style>
  html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
${looks.map(([look, t]) => `  .scene.${look} {${css(t)}\n  }`).join('\n')}
  .scene.dark { opacity: 0; }
  .cursor { position: absolute; left: 0; top: 0; visibility: hidden; object-fit: cover; }
  .keys { position: absolute; left: 50%; bottom: 18px; display: flex; gap: 8px; visibility: hidden; transform: translateX(-50%); z-index: 2; }
  .keys span { box-sizing: border-box; min-width: 36px; height: 34px; padding: 0 12px; display: flex; align-items: center; justify-content: center; border-radius: 8px; box-shadow: 0 1px 2px rgb(0 0 0 / 0.06), 0 6px 16px rgb(0 0 0 / 0.1); font: 600 16px/1 -apple-system, BlinkMacSystemFont, system-ui, sans-serif; }
${looks.map(([look, t, seen]) => { const f = face(t, seen); return `  .keys.${look} span { background: ${f.fill}; color: ${f.ink}; border: ${f.edge}; }`; }).join('\n')}
</style>
${looks.map(([look, t, seen]) => html(look, t, seen)).join('\n')}
${keys.map((key, i) => `<img class="cursor" data-key="${escapeHtml(key)}" id="cursor-${i}" src="${escapeHtml(cursors[key].src)}" alt="">`).join('')}
${looks.map(([look]) => `<div class="keys ${look}"></div>`).join('\n')}
<script>
  const box = ${JSON.stringify(box)};
  const art = ${JSON.stringify(Object.fromEntries(keys.map((key) => [key, { size: cursors[key].size, hotspot: cursors[key].hotspot, shadow: cursors[key].shadow, spin: cursors[key].spin }])))};
  const pressScale = ${cursor.pressScale};
  const byKey = {};
  const fit = (img) => {
    const a = art[img.dataset.key], k = box.k;
    const [w, h] = a.size ?? [img.naturalWidth, img.naturalHeight];
    Object.assign(img.style, { width: w * k + 'px', height: h * k + 'px', transformOrigin: a.hotspot[0] * k + 'px ' + a.hotspot[1] * k + 'px',
      filter: a.shadow ? 'drop-shadow(0 ' + a.shadow.y * k + 'px ' + a.shadow.blur * k + 'px rgb(0 0 0 / ' + a.shadow.alpha + '))' : 'none' });
    byKey[img.dataset.key] = img;
  };
  window.setup = () => { for (const img of document.querySelectorAll('.cursor')) fit(img); };
  window.addCursor = async ({ key, src, hotspot }) => {
    art[key] = { hotspot };
    const img = Object.assign(document.createElement('img'), { className: 'cursor', alt: '', src });
    img.dataset.key = key;
    document.body.append(img);
    await img.decode();
    fit(img);
  };
  const scenes = [...document.querySelectorAll('.scene')];
  const darkScene = document.querySelector('.scene.dark');
  const sx = (x) => box.contentLeft + x * box.k, sy = (y) => box.contentTop + y * box.k;
  const show = async (img, src) => { if (img.getAttribute('src') !== src) { img.src = src; await img.decode(); } };
  const caretWidth = Math.max(1, Math.round(${theme.caret.width} * box.k)), caretRadius = ${theme.caret.radius} * box.k;
  const dress = (bar, { tone, colors }, address, history) => {
    bar.className = 'bar ' + tone;
    for (const [name, color] of Object.entries(colors)) bar.style.setProperty('--' + name, color);
    bar.querySelector('.address-text').textContent = address;
    for (const way of ['back', 'forward']) bar.querySelector('.' + way).classList.toggle('off', !history[way]);
  };
  const paint = async (scene, footage, c) => {
    const fade = scene.querySelector('.fade');
    await show(scene.querySelector('.shot'), footage.src);
    if (footage.fade) await show(fade, footage.fade.src);
    fade.style.opacity = footage.fade ? footage.fade.opacity : 0;
    const caret = scene.querySelector('.caret');
    caret.style.display = c && c.opacity > 0 ? 'block' : 'none';
    if (c) Object.assign(caret.style, { left: Math.round(c.x * box.k) + 'px', top: Math.round(c.y * box.k) + 'px', width: caretWidth + 'px', borderRadius: caretRadius + 'px', height: Math.round(c.height * box.k) + 'px', background: c.color, opacity: c.opacity });
  };
  window.render = async ({ footage, overlay: o, address, history, bars, dark, at }) => {
    if (darkScene) darkScene.style.opacity = dark;
    document.querySelectorAll('.bar').forEach((bar, i) => dress(bar, bars[i], address, history));
    const shown = darkScene ? scenes.filter((s) => (s === darkScene ? dark > 0 : dark < 1)) : scenes;
    await Promise.all(shown.map((s) => paint(s, footage, o.caret)));
    for (const c of Object.values(byKey)) c.style.visibility = 'hidden';
    for (const [key, share] of o.cursors) {
      const img = byKey[key], opacity = o.opacity * share, { hotspot: h, spin } = art[key];
      img.style.visibility = opacity > 0 ? 'visible' : 'hidden';
      img.style.opacity = opacity;
      img.style.transform = 'translate(' + (sx(o.x) - h[0] * box.k) + 'px,' + (sy(o.y) - h[1] * box.k) + 'px) scale(' + (o.pressed ? pressScale : 1) + ')';
      if (spin) img.style.objectPosition = '0 ' + ((Math.floor(at / spin.every) % spin.steps) / (spin.steps - 1)) * 100 + '%';
    }
    const showKeys = o.keys && o.keys.opacity > 0;
    for (const row of document.querySelectorAll('.keys')) {
      row.replaceChildren();
      row.style.visibility = showKeys ? 'visible' : 'hidden';
      if (!showKeys) continue;
      for (const label of o.keys.labels) {
        const cap = document.createElement('span');
        cap.textContent = label;
        row.append(cap);
      }
      row.style.opacity = o.keys.opacity * (row.classList.contains('dark') ? dark : 1);
    }
  };
</script>`;
}
