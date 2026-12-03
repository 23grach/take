import fs from 'node:fs';
import path from 'node:path';
import { escapeHtml } from '../escape-html.ts';
import { PHONE } from '../take/phone-geometry.ts';
import type { PhoneLayout, PhoneTheme } from './phone.ts';
import type { GlassLook } from './glass.ts';
import { LETTERS, NUMBERS, RUSSIAN, type KeyboardLayout } from './phone-keyboard.ts';
import { phoneStageScript } from './phone-stage-script.ts';
import type { Theme } from './stage.ts';

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

function keyboardHtml(icon: (name: string) => string, layout: KeyboardLayout): string {
  const rows = { letters: LETTERS, russian: RUSSIAN, numbers: NUMBERS }[layout];
  const chars = (keys: string) => [...keys].map((c) => `<div class="key char" data-key="${escapeHtml(c)}"><span>${escapeHtml(c)}</span></div>`).join('');
  const toggle = layout === 'numbers' ? '<span class="label en">ABC</span><span class="label ru">АБВ</span>' : '<span class="label">123</span>';
  const side = layout === 'numbers'
    ? `<div class="key side" data-key="symbols">${icon('symbols')}</div>`
    : `<div class="key side" data-key="shift">${icon('shift')}${icon('shiftOn')}</div>`;
  const third = layout === 'russian'
    ? `<div class="row even">${side}${chars(rows[2])}<div class="key side" data-key="delete">${icon('delete')}</div></div>`
    : `<div class="row third">${side}<div class="center">${chars(rows[2])}</div><div class="key side" data-key="delete">${icon('delete')}</div></div>`;
  return `<div class="layout" data-layout="${layout}">
      <div class="row">${chars(rows[0])}</div>
      <div class="row${layout === 'letters' ? ' inset' : ''}">${chars(rows[1])}</div>
      ${third}
      <div class="row bottom"><div class="key toggle" data-key="toggle">${toggle}</div><div class="key toggle" data-key="emoji">${icon('emoji')}${icon('emojiFill')}</div><div class="key space" data-key="space"><span class="language en">EN</span><span class="language ru">ру</span></div><div class="key return" data-key="return">${icon('return')}</div></div>
    </div>`;
}

export function edgeLayers({ blur, full, depth, steps }: PhoneTheme['edge']): { blur: number; solidTo: number; clearAt: number }[] {
  const band = (depth - full) / steps;
  return Array.from({ length: steps }, (_, i) => ({ blur: (blur / steps) * Math.sqrt(2 * i + 1), solidTo: depth - (i + 1) * band, clearAt: depth - i * band }));
}

function softEdge(edge: PhoneTheme['edge'], k: number): string {
  return edgeLayers(edge).map(({ blur, solidTo, clearAt }) => {
    const mask = `linear-gradient(to bottom, #000 ${solidTo * k}px, transparent ${clearAt * k}px)`;
    return `<div class="soft-edge" style="height: ${(edge.depth + 3 * edge.blur) * k}px; backdrop-filter: blur(${blur * k}px); -webkit-mask-image: ${mask}; mask-image: ${mask};"></div>`;
  }).join('');
}

export function phoneStageHtml(theme: Theme, phone: PhoneTheme, glass: GlassLook, themeDir: string, box: PhoneLayout, page: [number, number], address: string, showsSafari = true): string {
  const [W, H] = theme.stage.size;
  const { statusBar: bar, finger, safari, keyboard: kb } = phone;
  const [sw, sh] = PHONE.screen;
  const file = (name: string) => fs.readFileSync(path.join(themeDir, name), 'utf8').trim();
  const icon = (name: string) => `<i class="icon ${kebab(name)}">${file(phone.icons[name])}</i>`;
  const art = `/theme/${encodeURIComponent(phone.art)}`;
  const place = (l: number, t: number, w: number, h: number) => `left: ${l}px; top: ${t}px; width: ${w}px; height: ${h}px;`;
  const domain = address.split('/')[0].replace(/^www\./, '');
  const colors = Object.keys(phone.light)
    .map((name) => `--${kebab(name)}: color-mix(in srgb, ${phone.light[name]}, ${phone.dark[name]} calc(var(${name === 'ink' ? '--dark' : '--tone'}) * 100%));`)
    .concat(`--glass-shadow: color-mix(in srgb, ${glass.light.shadow}, ${glass.dark.shadow} calc(var(--tone) * 100%));`)
    .join('\n    ');
  const { accessory, panel } = PHONE.keyboard;
  const band = box.pageTop * box.k;
  return `<!doctype html>
<meta charset="utf-8">
<style>
  html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
  body { background: ${theme.stage.background}; -webkit-font-smoothing: antialiased; }
  .art { position: absolute; ${place(box.left, box.top, box.width, box.height)} display: block; }
  .art.shadow { filter: ${phone.shadow}; }
  .backing { position: absolute; ${place(box.screenLeft - 1, box.screenTop - 1, box.screenWidth + 2, box.screenHeight + 2)} border-radius: ${box.screenRadius + 1}px; background: #000; }
  .screen { position: absolute; ${place(box.screenLeft, box.screenTop, box.screenWidth, box.screenHeight)} border-radius: ${box.screenRadius}px; overflow: hidden;
    --dark: 0;
    --tone: 0;
    ${colors} }
  .viewport { position: absolute; inset: 0; filter: opacity(1); }
  .scene { position: absolute; inset: 0; }
  .band { position: absolute; left: 0; top: 0; width: 100%; height: ${band + 1}px; display: block; }
  .page { position: absolute; left: 0; top: ${band}px; width: 100%; height: ${page[1] * box.k}px; overflow: hidden; }
  .page img { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .floor { position: absolute; left: 0; top: ${band + page[1] * box.k}px; width: 100%; height: ${Math.ceil(sh * box.k)}px; display: none; }
  .bare .band, .bare .soft-edge, .bare #chin, .bare .status, .bare #back, .bare #tabs, .bare #field { display: none; }
  .soft-edge { position: absolute; left: 0; top: 0; width: 100%; pointer-events: none; }
  #caret { position: absolute; left: 0; top: 0; display: none; }
  .points { position: absolute; transform: scale(${box.k}); transform-origin: 0 0; pointer-events: none; }
  .ui { left: 0; top: 0; width: ${sw}px; height: ${sh}px; }
  #chin { position: absolute; left: 0; width: ${sw}px; display: none; }
  .status { position: absolute; left: 0; top: 0; width: ${sw}px; height: ${PHONE.statusBar}px; display: flex; align-items: center; justify-content: center;
    padding: 11px 8px 0; box-sizing: border-box; color: var(--ink); }
  .time { flex: 1; height: 13px; display: flex; align-items: center; justify-content: center; font: ${bar.font}; white-space: nowrap; }
  .island { width: 95px; align-self: stretch; }
  .levels { flex: 1; display: flex; gap: 8px; align-items: center; justify-content: center; }
  .cellular { display: flex; gap: 2.333px; align-items: flex-end; padding-top: 1.333px; }
  .cellular i { width: 3.333px; border-radius: 4px; background: currentColor; }
  .levels svg { display: block; }
  .icon { position: absolute; display: block; line-height: 0; font-style: normal; }
  .icon svg { display: block; }
  .glass { position: absolute; border-radius: 24px; box-shadow: 0 6px 10px -3px var(--glass-shadow); }
  .lens { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
  .button { width: 48px; height: 48px; top: ${sh - PHONE.safariBar}px; color: var(--glyph); }
  #back { left: 34px; } #tabs { left: 320px; }
  .glass > .icon { top: 50%; translate: 0 -50%; }
  .button > .icon { left: 50%; translate: -50% -50%; }
  #field { color: var(--glyph); }
  #field .menu { left: 14px; } #field .reload { right: 12.64px; }
  .address { position: absolute; left: 40px; right: 40px; top: 50%; transform: translateY(-50%); text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .address.big { font: ${safari.font}; }
  .address.small { left: 0; right: 0; font: ${safari.pillFont}; color: var(--pill-text); }
  #keys { position: absolute; left: 0; top: ${accessory}px; width: ${sw}px; }
  #accessory { left: 17px; top: 0; width: 368px; height: 48px; color: var(--accessory-glyph); }
  #accessory .up { left: 14.73px; } #accessory .down { left: 68.73px; } #accessory .done { left: 333px; }
  #accessory .off { color: var(--accessory-glyph-off); }
  .keyboard { position: absolute; left: 0; top: ${panel - accessory}px; width: ${sw}px; height: ${sh - panel}px; box-sizing: border-box; padding: 25px 6.33px 0 6.67px;
    border-radius: 27px 27px 62.16px 62.16px; background: var(--kb-background); backdrop-filter: blur(${kb.blur}px);
    box-shadow: inset 0 0 0 1px var(--kb-border), inset 0 1px 2px var(--kb-inset-soft), inset 0 0 1px var(--kb-inset-hair); }
  .layout { display: none; flex-direction: column; gap: 11px; position: relative; }
  .row { display: flex; gap: 6px; height: 43px; }
  .row.inset { padding: 0 19.83px; }
  .row.third { gap: 13.67px; }
  .center { flex: 1; display: flex; gap: 6px; }
  .key { position: relative; flex: 1; min-width: 0; border-radius: 8.5px; background: var(--key); color: var(--key-text);
    display: flex; align-items: center; justify-content: center; }
  .key.down { background: var(--key-pressed); }
  .key.char span { font: ${kb.letterFont}; margin-top: -2px; }
  .shifted .layout:not([data-layout="numbers"]) .key.char span { text-transform: uppercase; }
  .key.side { flex: 0 0 45.33px; }
  .key.toggle { flex: 0 0 43.33px; }
  .key.return { flex: 0 0 93px; }
  .key .icon { position: static; }
  .key[data-key="emoji"] { display: grid; place-items: center; }
  .key[data-key="emoji"] .icon { grid-area: 1 / 1; }
  .key .emoji { opacity: calc(1 - var(--tone)); } .key .emoji-fill { opacity: var(--tone); }
  .key .label { font: ${kb.labelFont}; margin-top: -2.67px; }
  .key .language { position: absolute; right: 5.67px; bottom: 4px; font: ${kb.languageFont}; color: var(--kb-language); }
  .keyboard[data-language="en"] .ru, .keyboard[data-language="ru"] .en { display: none; }
  .key .shift-on, .shifted .key .shift { display: none; }
  .shifted .key .shift-on { display: block; }
  .kb-icon { color: var(--kb-icon); }
  .kb-icon.globe { left: 29px; bottom: 26px; } .kb-icon.mic { left: 350.07px; bottom: 25.4px; }
  .callout { position: absolute; display: none; filter: drop-shadow(0 0 0.5px rgb(0 0 0 / 0.25)) drop-shadow(0 4px 10px rgb(0 0 0 / 0.18)); }
  .callout svg { position: absolute; inset: 0; overflow: visible; }
  .callout path { fill: var(--callout); }
  .callout span { position: absolute; left: 0; right: 0; top: 2px; text-align: center; font: ${kb.calloutFont}; color: var(--key-text); }
  .touch { left: ${box.contentLeft}px; top: ${box.contentTop}px; width: ${page[0]}px; height: ${page[1]}px; }
  #finger { position: absolute; left: 0; top: 0; width: ${finger.size}px; height: ${finger.size}px; margin: ${-finger.size / 2}px 0 0 ${-finger.size / 2}px;
    border-radius: 50%; box-sizing: border-box; background: ${finger.fill}; border: ${finger.border}; box-shadow: ${finger.shadow}; visibility: hidden; }
</style>
${showsSafari ? `<img class="art shadow" src="${art}" alt="">
<div class="backing"></div>` : ''}
<div class="screen${showsSafari ? '' : ' bare'}" id="screen">
  <div class="viewport">
    <div class="scene" id="scene">
      <canvas class="band" id="band"></canvas><canvas class="band" id="band-fade" style="opacity: 0"></canvas>
      <div class="page"><img id="shot" alt=""><img id="fade" alt="" style="opacity: 0"><div id="caret"></div></div>
      <canvas class="floor" id="floor"></canvas>
    </div>
    ${softEdge(phone.edge, box.k)}
  </div>
  <div class="points ui">
    <div id="chin"></div>
    <div class="status">
      <div class="time">${escapeHtml(bar.time)}</div>
      <div class="island"></div>
      <div class="levels">
        <div class="cellular">${[6.333, 8.67, 11, 13.667].map((h) => `<i style="height: ${h}px"></i>`).join('')}</div>
        ${file(bar.wifi)}
        ${file(bar.battery)}
      </div>
    </div>
    <div class="glass button" id="back">${icon('back')}</div>
    <div class="glass button" id="tabs">${icon('tabs')}</div>
    <div id="keys">
      <div class="glass" id="accessory">${icon('up')}${icon('down')}${icon('done')}</div>
      <div class="keyboard" id="keyboard">
        ${keyboardHtml(icon, 'letters')}
        ${keyboardHtml(icon, 'russian')}
        ${keyboardHtml(icon, 'numbers')}
        <div class="kb-icon globe icon">${file(phone.icons.globe)}</div>
        <div class="kb-icon mic icon">${file(phone.icons.mic)}</div>
        <div class="callout" id="callout"><svg><path></path></svg><span></span></div>
      </div>
    </div>
    <div class="glass" id="field">${icon('menu')}${icon('reload')}<div class="address big">${escapeHtml(domain)}</div><div class="address small">${escapeHtml(domain)}</div></div>
  </div>
</div>
${showsSafari ? `<img class="art" src="${art}" alt="">` : ''}
<div class="points touch"><div id="finger"></div></div>
${phoneStageScript(theme, phone, glass, box, page)}`;
}
