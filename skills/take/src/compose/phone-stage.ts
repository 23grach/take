import fs from 'node:fs';
import path from 'node:path';
import { escapeHtml } from '../escape-html.ts';
import { keyboardAt, PHONE } from '../take/phone-geometry.ts';
import type { PhoneLayout, PhoneTheme } from './phone.ts';
import type { KeyboardField, KeyboardLanguage } from '../drivers/web/events.ts';
import type { GlassLook } from './glass.ts';
import { LETTERS, PAGES } from './phone-keyboard.ts';
import { phoneStageScript } from './phone-stage-script.ts';
import type { Theme } from './stage.ts';

const FLOOR_OVERLAP = 2;

const kebab = (s: string) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

type Icon = (name: string) => string;

const KEY_LETTERS = ['', 'ABC', 'DEF', 'GHI', 'JKL', 'MNO', 'PQRS', 'TUV', 'WXYZ'];
const RETURN_ICONS: Record<KeyboardField['enter'], string> = { return: 'return', next: 'next', go: 'go', search: 'search', send: 'send', done: 'doneKey' };

const LANGUAGE_MARKS: Record<KeyboardLanguage, string> = { en: 'EN', ru: 'ру', de: 'DE', fr: 'FR', es: 'ES' };

const drawn = (c: string) => escapeHtml(c.replace('*', '∗'));
const charKey = (c: string, more = '') => `<div class="key char${more}" data-key="${escapeHtml(c)}"><span>${drawn(c)}</span></div>`;
const deleteKey = (icon: Icon, kind: string) => `<div class="key ${kind}" data-key="delete">${icon('delete')}${icon('deleteFill')}</div>`;

function pageHtml(icon: Icon, layout: keyof typeof PAGES): string {
  const rows = PAGES[layout].map((keys) => [...keys].map((c) => charKey(c)).join(''));
  const lettered = layout !== 'numbers' && layout !== 'symbols';
  const toggle = lettered ? '<span class="label">123</span>' : '<span class="label latin">ABC</span><span class="label cyrillic">АБВ</span>';
  const side = lettered
    ? `<div class="key side" data-key="shift">${icon('shift')}${icon('shiftOn')}</div>`
    : `<div class="key side" data-key="more">${layout === 'numbers' ? icon('symbols') : '<span class="label small">123</span>'}</div>`;
  const third = layout === 'russian'
    ? `<div class="row even">${side}${rows[2]}${deleteKey(icon, 'side')}</div>`
    : `<div class="row third${layout === 'german' ? ' apart' : ''}">${side}<div class="center">${rows[2]}</div>${deleteKey(icon, 'side')}</div>`;
  const marks = Object.entries(LANGUAGE_MARKS).map(([language, mark]) => `<span class="language ${language}">${mark}</span>`).join('');
  const returns = Object.entries(RETURN_ICONS).map(([enter, name]) => `<div class="enter ${enter}">${icon(name)}</div>`).join('');
  return `<div class="layout" data-layout="${layout}">
      <div class="row">${rows[0]}</div>
      <div class="row${layout === 'letters' ? ' inset' : ''}">${rows[1]}</div>
      ${third}
      <div class="row bottom"><div class="key toggle" data-key="toggle">${toggle}</div><div class="key toggle" data-key="emoji">${icon('emoji')}${icon('emojiFill')}</div><div class="key space" data-key="space">${marks}</div>${charKey('@', ' beside at')}${charKey('.', ' beside dot')}${charKey('/', ' beside slash')}<div class="key beside com" data-key=".com"><span class="label">.com</span></div><div class="key return" data-key="return">${returns}</div></div>
    </div>`;
}

function padHtml(icon: Icon, layout: 'pad' | 'padSymbols'): string {
  const digit = (n: number, more = '') => `<div class="key${more}" data-key="${n % 10}"><b>${n % 10}</b><small>${KEY_LETTERS[n - 1] ?? ''}</small></div>`;
  const key = (c: string, kind: string) => `<div class="key ${kind}" data-key="${c}"><span>${drawn(c)}</span></div>`;
  const cell = layout === 'pad' ? (n: number) => digit(n) : (n: number) => ({ 4: key('pause', 'word'), 6: key('wait', 'word'), 7: key('*', 'sign'), 9: key('#', 'sign') })[n] ?? digit(n, ' off');
  const last = layout === 'pad'
    ? `${key('+*#', 'bare for-phone')}${key('.', 'bare for-decimal')}<div class="key bare for-digits"></div>${digit(10)}`
    : `${key('123', 'bare')}${key('+', 'sign')}`;
  return `<div class="layout numpad" data-layout="${layout}">
      ${[0, 1, 2].map((row) => `<div class="row">${[1, 2, 3].map((column) => cell(3 * row + column)).join('')}</div>`).join('')}
      <div class="row">${last}${deleteKey(icon, 'bare')}</div>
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
  const [sw, sh] = [PHONE.screen[0], box.pageTop + page[1]];
  const file = (name: string) => fs.readFileSync(path.join(themeDir, name), 'utf8').trim();
  const icon = (name: string) => `<i class="icon ${kebab(name)}">${file(phone.icons[name])}</i>`;
  const art = `/theme/${encodeURIComponent(phone.art)}`;
  const place = (l: number, t: number, w: number, h: number) => `left: ${l}px; top: ${t}px; width: ${w}px; height: ${h}px;`;
  const colors = Object.keys(phone.light)
    .map((name) => `--${kebab(name)}: color-mix(in srgb, ${phone.light[name]}, ${phone.dark[name]} calc(var(${name === 'ink' ? '--dark' : '--tone'}) * 100%));`)
    .concat(`--glass-shadow: color-mix(in srgb, ${glass.lens.light.shadow}, ${glass.lens.dark.shadow} calc(var(--tone) * 100%));`)
    .join('\n    ');
  const { accessory, panel } = keyboardAt(sh);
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
  .floor { position: absolute; left: 0; top: ${band + page[1] * box.k - FLOOR_OVERLAP}px; width: 100%; height: ${Math.ceil(sh * box.k)}px; display: none; }
  .bare .band, .bare .soft-edge, .bare #cap, .bare #chin, .bare .status, .bare #back, .bare #tabs, .bare #field { display: none; }
  #cap { position: absolute; left: 0; bottom: 100%; width: 100%; height: ${Math.ceil(band) + 1}px; display: none; }
  .soft-edge { position: absolute; left: 0; top: 0; width: 100%; pointer-events: none; }
  #caret { position: absolute; left: 0; top: 0; display: none; border-radius: 99px; }
  .points { position: absolute; transform: scale(${box.k}); transform-origin: 0 0; pointer-events: none; }
  .ui { left: 0; top: 0; width: ${sw}px; height: ${sh}px; }
  #chin { position: absolute; left: 0; top: 0; width: ${sw}px; height: ${sh}px; display: none; }
  .status { position: absolute; left: 0; top: 0; width: ${sw}px; height: ${PHONE.statusBar}px; color: var(--ink); }
  .status svg { position: absolute; left: 0; top: 0; overflow: visible; }
  .time { width: 163.33px; translate: 0 21.67px; text-align: center; font: ${bar.font}; white-space: nowrap; }
  .cellular svg { translate: 277.33px 26px; }
  .wifi svg { translate: 305.67px 25.17px; }
  .battery svg { translate: 333px 25.33px; }
  .icon { position: absolute; display: block; line-height: 0; font-style: normal; }
  .icon svg { display: block; overflow: visible; }
  .glass { position: absolute; border-radius: 24px; }
  .pane { position: absolute; inset: 0; border-radius: inherit; box-shadow: 0 10px 6px -2px var(--glass-shadow); }
  .lens { position: absolute; left: 0; top: 0; display: block; transform-origin: 0 0; }
  #back, #tabs, #field { left: 0; top: 0; }
  #back > .icon, #tabs > .icon, #field > .icon { left: 0; top: 0; transform-origin: 0 0; }
  #tabs { color: var(--glyph); }
  #back { color: color-mix(in srgb, var(--glyph-off), var(--glyph) calc(var(--history) * 100%)); }
  #field { font: ${safari.font}; color: var(--address); }
  .address { position: absolute; left: 0; top: 0; }
  .address span { display: block; width: max-content; white-space: pre; }
  .warning { color: var(--address-off); }
  #keys { position: absolute; left: 0; top: ${accessory}px; width: ${sw}px; }
  #accessory { left: 16px; top: 0; width: 370px; height: 48px; color: var(--accessory-glyph); }
  #accessory .icon { left: 0; top: 0; }
  #accessory .up { translate: 15.73px 18.69px; } #accessory .down { translate: 69.73px 19.35px; } #accessory .done { translate: 335.67px 15.33px; }
  #accessory .off { color: var(--accessory-glyph-off); }
  #autofill { position: absolute; left: 118.67px; top: 14px; font: ${kb.accessoryFont}; color: var(--tint); white-space: nowrap; }
  .keyboard { position: absolute; left: 0; top: ${panel - accessory}px; width: ${sw}px; box-sizing: border-box;
    border-radius: 27px 27px 62.16px 62.16px; background: var(--kb-background); backdrop-filter: blur(${kb.blur}px);
    box-shadow: inset 0 0 0 1px var(--kb-border), inset 0 1px 2px var(--kb-inset-soft), inset 0 0 1px var(--kb-inset-hair); }
  .saved { position: absolute; left: 0; right: 0; bottom: 291px; height: 24px; display: none; align-items: center; justify-content: center; gap: 7.67px; font: ${kb.wordFont}; color: var(--word); }
  .saved::before, .saved::after { content: ''; position: absolute; left: 30px; top: 0; bottom: 0; width: 1px; background: var(--word-line); }
  .saved::after { left: 371px; }
  .saved .icon { position: static; color: var(--passwords); }
  .keyboard.passwords .saved { display: flex; }
  .layout { position: absolute; left: 6.67px; right: 6.33px; bottom: 71px; display: none; flex-direction: column; gap: 11px; }
  .row { display: flex; gap: 6px; height: 43px; }
  .row.inset { padding: 0 19.83px; }
  .row.third { gap: 13.67px; } .row.apart { gap: 26.2px; }
  .center { flex: 1; display: flex; gap: 6px; }
  .key { position: relative; flex: 1; min-width: 0; border-radius: 8.5px; background: var(--key); color: var(--key-text);
    display: flex; align-items: center; justify-content: center; }
  .key.down { background: var(--key-pressed); }
  .key.held { background: linear-gradient(rgb(0 0 0 / 0.05), transparent 60%) var(--key-held); box-shadow: inset 0 0 0 0.5px rgb(255 255 255 / calc(0.3 * (1 - var(--tone)))); }
  .key.char span { font: ${kb.capitalFont}; font-stretch: 96%; font-feature-settings: "case"; margin-top: 0.9px; }
  .keyboard:not(.shifted) :is(${Object.values(LETTERS).map((layout) => `[data-layout="${layout}"]`).join(', ')}) .key.char:not(.beside) span { font: ${kb.letterFont}; font-stretch: 98%; margin-top: -1.7px; }
  .shifted .key.char span { text-transform: uppercase; }
  .shifted [data-layout="french"] .key[data-key="’"] span { font-size: 0; } .shifted [data-layout="french"] .key[data-key="’"] span::after { content: "´"; font: ${kb.capitalFont}; }
  .key.char[data-key="#"] span { font-size: 25px; font-feature-settings: normal; } .key.char[data-key="•"] span { font-size: 33px; }
  .key.side { flex: 0 0 45.33px; }
  .key.toggle { flex: 0 0 43.33px; }
  .key.return { flex: 0 0 93px; }
  .key.beside, .enter { display: none; }
  .keyboard[data-bottom="wide"] .toggle[data-key="toggle"] { flex-basis: 92.67px; }
  .keyboard[data-bottom="wide"] .toggle[data-key="emoji"], .keyboard[data-bottom="url"] .space { display: none; }
  .keyboard[data-bottom="email"] .at, .keyboard[data-bottom="email"] .dot { display: flex; flex: 0 0 43.33px; }
  .keyboard[data-bottom="url"] :is(.dot, .slash, .com) { display: flex; }
  .keyboard[data-bottom="search"] .dot { display: flex; flex: 0 0 33.33px; }
  .keyboard[data-bottom="search"] .return { flex-basis: 63px; }
  ${Object.keys(RETURN_ICONS).map((enter) => `.keyboard[data-enter="${enter}"] .enter.${enter}`).join(', ')} { display: block; }
  .keyboard:not([data-enter="return"], [data-enter="next"]) .return:not(.down) { background: var(--action); color: #fff; }
  .keyboard:not([data-enter="return"], [data-enter="next"]) .return.down { background: var(--key); }
  .key .icon { position: static; }
  .keyboard svg { overflow: visible; }
  .key.down .delete, .key:not(.down) .delete-fill { display: none; }
  .key .symbols svg { width: 23.67px; height: auto; }
  .enter { margin-top: -4.6px; } .enter.return { margin-top: -2px; } .enter.search { margin-top: -3.4px; }
  .key[data-key="emoji"] { display: grid; place-items: center; padding-bottom: 2px; }
  .key[data-key="emoji"] .icon { grid-area: 1 / 1; }
  .key .emoji { opacity: calc(1 - var(--tone)); } .key .emoji-fill { opacity: var(--tone); }
  .key .label { font: ${kb.labelFont}; margin-top: -1.3px; }
  .key .label.small { font-size: 15.5px; margin-top: 0; }
  .key.com .label { font-size: 19px; margin-top: -6.3px; }
  .key.dot span { margin-top: -3.2px; } .keyboard[data-bottom="url"] .dot span { margin-top: 1.6px; }
  .key.slash span { font-size: 19.3px; }
  .key .language { position: absolute; right: 5.67px; bottom: 4px; font: ${kb.languageFont}; color: var(--kb-language); }
  .keyboard[data-language="ru"] .latin, .keyboard:not([data-language="ru"]) .cyrillic, .language { display: none; }
  ${Object.keys(LANGUAGE_MARKS).map((language) => `.keyboard[data-language="${language}"] .language.${language}`).join(', ')} { display: block; }
  .key .shift-on, .shifted .key .shift { display: none; }
  .shifted .key .shift-on { display: block; }
  .numpad { left: 4.87px; right: 6.13px; bottom: 68px; gap: 6px; }
  .numpad .row { gap: 6.27px; height: 48px; }
  .numpad .key { display: block; text-align: center; font: ${kb.padFont}; }
  .numpad b { display: block; padding-top: 5.7px; font-weight: inherit; }
  .numpad small { display: block; margin-top: 0.9px; font: ${kb.padLettersFont}; letter-spacing: 1.5px; text-indent: 1.5px; }
  .numpad .off { color: color-mix(in srgb, var(--key-text) 30%, transparent); }
  .numpad :is(.word, .sign, .bare) { display: flex; align-items: center; justify-content: center; }
  .numpad .word { font: ${kb.wordFont}; font-size: 16px; }
  .numpad .sign { font-size: 29px; padding-top: 1px; } .numpad .sign[data-key="#"] { font-size: 25.2px; padding-top: 4px; }
  .numpad .for-phone { letter-spacing: 3px; text-indent: 3px; padding-top: 1px; } .numpad :is(.for-decimal, [data-key="123"]) { padding-bottom: 4px; }
  .numpad .down { background: var(--pad-pressed); }
  .numpad .bare { background: none; }
  .numpad .bare .icon svg { width: 24.67px; height: 20.33px; stroke-width: 1.15px; }
  .keyboard:not([data-keys="phone"]) .for-phone, .keyboard:not([data-keys="decimal"]) .for-decimal, .keyboard:not([data-keys="digits"]) .for-digits { display: none; }
  .kb-icon { color: var(--kb-icon); }
  .kb-icon.globe { left: 29px; bottom: 26.67px; } .kb-icon.mic { left: 350.07px; bottom: 26.4px; }
  .keyboard:is([data-keys="phone"], [data-keys="digits"], [data-keys="decimal"]) .kb-icon, .keyboard:is([data-keys="password"], [data-keys="url"]) .mic { display: none; }
  #callout { position: absolute; display: none; height: 66px; align-items: center; justify-content: center; border-radius: 18px; background: var(--callout); color: var(--key-text);
    font: ${kb.calloutFont}; font-stretch: 94%; box-shadow: 0 0 1px rgb(0 0 0 / 0.08), 0 1px 12px rgb(0 0 0 / 0.09); }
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
      <canvas class="floor" id="floor"></canvas>
      <div class="page"><img id="shot" alt=""><img id="fade" alt="" style="opacity: 0"><div id="caret"></div></div>
    </div>
    ${softEdge(phone.edge, box.k)}
    <div id="cap"></div>
  </div>
  <div class="points ui">
    <div id="chin"></div>
    <div class="status">
      <div class="time">${escapeHtml(bar.time)}</div>
      <div class="cellular">${file(bar.cellular)}</div>
      <div class="wifi">${file(bar.wifi)}</div>
      <div class="battery">${file(bar.battery)}</div>
    </div>
    <div class="glass" id="back">${icon('back')}</div>
    <div class="glass" id="tabs">${icon('tabs')}</div>
    <div id="keys">
      <div class="glass" id="accessory">${icon('up')}${icon('down')}<div id="autofill">AutoFill Contact</div>${icon('done')}</div>
      <div class="keyboard" id="keyboard">
        <div class="saved">${icon('passwords')}Passwords</div>
        ${(Object.keys(PAGES) as (keyof typeof PAGES)[]).map((layout) => pageHtml(icon, layout)).join('')}
        ${padHtml(icon, 'pad')}
        ${padHtml(icon, 'padSymbols')}
        <div class="kb-icon globe icon">${file(phone.icons.globe)}</div>
        <div class="kb-icon mic icon">${file(phone.icons.mic)}</div>
        <div id="callout"></div>
      </div>
    </div>
    <div class="glass" id="field">${icon('menu')}${icon('reload')}<div class="address warning"><span></span></div><div class="address host"><span>${escapeHtml(address)}</span></div></div>
  </div>
</div>
${showsSafari ? `<img class="art" src="${art}" alt="">` : ''}
<div class="points touch"><div id="finger"></div></div>
${phoneStageScript(phone, glass, box, page)}`;
}
