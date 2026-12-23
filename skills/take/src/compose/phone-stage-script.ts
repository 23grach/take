import { keyboardAt, PHONE } from '../take/phone-geometry.ts';
import type { PhoneLayout, PhoneTheme } from './phone.ts';
import { LUMA, type GlassLook } from './glass.ts';

const HAZE_CELL = 2;

export function phoneStageScript(phone: PhoneTheme, glass: GlassLook, box: PhoneLayout, page: [number, number]): string {
  const { safari } = phone;
  const [sw, sh] = [PHONE.screen[0], box.pageTop + page[1]];
  const { accessory, panel } = keyboardAt(sh);
  const [screenFrom, pageFrom, pageTo] = [box.screenTop, box.contentTop, box.contentTop + page[1] * box.k].map(Math.round);
  return `<script>
  const lumaOf = (r, g, b) => ${LUMA[0]} * r + ${LUMA[1]} * g + ${LUMA[2]} * b;
  const k = ${box.k};
  const $ = (id) => document.getElementById(id);
  const shot = $('shot'), fade = $('fade'), band = $('band'), bandFade = $('band-fade');
  const screen = $('screen'), scene = $('scene'), finger = $('finger'), field = $('field'), keys = $('keys'), keyboard = $('keyboard');
  const back = $('back'), tabs = $('tabs'), callout = $('callout'), capBand = $('cap'), chinBand = $('chin'), pageEnd = $('floor');
  const host = field.querySelector('.host span'), warning = field.querySelector('.warning span');
  const menu = field.querySelector('.menu'), reload = field.querySelector('.reload');
  const accessoryUp = $('accessory').querySelector('.up'), accessoryDown = $('accessory').querySelector('.down');
  const layouts = [...keyboard.querySelectorAll('.layout')];
  const lerp = (a, b, t) => a + (b - a) * t;
  const clamp = (t) => Math.min(1, Math.max(0, t));
  const onPixel = (y, round) => round(y * devicePixelRatio) / devicePixelRatio;
  const pageStart = onPixel(${pageFrom}, Math.ceil);
  for (const rows of [band, bandFade]) rows.style.clipPath = 'inset(0 0 ' + (${box.screenTop} + rows.offsetHeight - pageStart) + 'px)';
  const bar = ${JSON.stringify(PHONE.bar)};
  let label = null;
  const show = async (img, src) => { if (img.getAttribute('src') !== src) { img.src = src; await img.decode(); } };
  const images = new Map();
  const image = (src) => {
    if (!images.has(src)) {
      const img = new Image();
      img.src = src;
      images.set(src, img.decode().then(() => img));
      if (images.size > 16) images.delete(images.keys().next().value);
    }
    return images.get(src);
  };
  const paint = async (ctx, { pieces }, s) => {
    const { width: w, height: h } = ctx.canvas;
    const sources = await Promise.all(pieces.map((p) => p.src && image(p.src)));
    ctx.clearRect(0, 0, w, h);
    pieces.forEach((p, i) => {
      const [y0, y1] = [Math.round(p.top * s), i === pieces.length - 1 ? h : Math.round((p.top + p.height) * s)];
      if (y1 <= y0) return;
      if (p.color) {
        ctx.fillStyle = p.color;
        return ctx.fillRect(0, y0, w, y1 - y0);
      }
      const img = sources[i], q = img.naturalWidth / ${page[0]}, rows = ((y1 - y0) / s) * q;
      const from = Math.max(0, Math.min(img.naturalHeight - rows, (p.row + y0 / s - p.top) * q));
      ctx.drawImage(img, 0, from, img.naturalWidth, rows, 0, y0, w, y1 - y0);
    });
  };
  const fit = (canvas) => {
    const [w, h] = [Math.round(canvas.offsetWidth * devicePixelRatio), Math.round(canvas.offsetHeight * devicePixelRatio)];
    if (canvas.width !== w || canvas.height !== h) Object.assign(canvas, { width: w, height: h });
    return canvas.getContext('2d');
  };
  const meter = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  meter.canvas.width = ${page[0]};
  meter.canvas.height = ${PHONE.pageTop};
  const line = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  window.edgeColor = async (src, y) => {
    const img = await image(src), q = img.naturalWidth / ${page[0]};
    Object.assign(line.canvas, { width: img.naturalWidth, height: 1 });
    line.drawImage(img, 0, Math.round((y - 1) * q), img.naturalWidth, Math.round(2 * q), 0, 0, img.naturalWidth, 1);
    const px = line.getImageData(0, 0, img.naturalWidth, 1).data;
    const seen = Array.from({ length: 29 }, (_, i) => {
      const o = 4 * Math.min(img.naturalWidth - 1, Math.round(((i + 1) / 28.5) * img.naturalWidth));
      return [px[o], px[o + 1], px[o + 2]];
    });
    const like = (a) => seen.filter((b) => a.reduce((sum, v, c) => sum + (v - b[c]) ** 2, 0) <= 36).length;
    const most = seen.reduce((best, color) => (like(color) > like(best) ? color : best));
    return like(most) > 29 * 0.67 ? 'rgb(' + most.join(' ') + ')' : null;
  };
  window.luma = async (band, cap) => {
    await paint(meter, band, 1);
    if (cap) {
      meter.globalAlpha = cap.opacity;
      meter.fillStyle = cap.color;
      meter.fillRect(0, 0, meter.canvas.width, meter.canvas.height);
      meter.globalAlpha = 1;
    }
    const px = meter.getImageData(0, 0, meter.canvas.width, meter.canvas.height).data;
    let sum = 0;
    for (let i = 0; i < px.length; i += 4) sum += lumaOf(px[i], px[i + 1], px[i + 2]) / 255;
    return sum / (px.length / 4);
  };
  window.setup = async () => {
    await Promise.all([...document.querySelectorAll('img.art')].map((img) => img.decode()));
  };
  const offset = (el) => {
    let [x, y] = [0, 0];
    for (let e = el; e && e !== keyboard; e = e.offsetParent) [x, y] = [x + e.offsetLeft, y + e.offsetTop];
    return [x, y];
  };
  const drawKeyboard = (kb) => {
    keys.style.transform = 'translateY(' + ((1 - kb.up) * (${sh - accessory + 20} + kb.rise) - kb.rise) + 'px)';
    keyboard.style.height = ${sh - panel} + kb.rise + 'px';
    keyboard.classList.toggle('shifted', kb.shift);
    keyboard.classList.toggle('passwords', kb.passwords);
    accessoryUp.classList.toggle('off', !kb.previous);
    accessoryDown.classList.toggle('off', !kb.next);
    $('autofill').style.display = kb.autofill ? '' : 'none';
    const { keys: kind, bottom, enter, language } = kb;
    Object.assign(keyboard.dataset, { keys: kind, bottom, enter, language });
    for (const l of layouts) l.style.display = l.dataset.layout === kb.layout ? 'flex' : '';
    for (const el of keyboard.querySelectorAll('.key.down, .key.held')) el.classList.remove('down', 'held');
    callout.style.display = 'none';
    const layout = layouts.find((l) => l.dataset.layout === kb.layout);
    const key = kb.pressed && [...layout.querySelectorAll('.key')].find((e) => e.dataset.key === kb.pressed && e.offsetWidth > 0);
    if (!key) return;
    if (!key.classList.contains('char')) return key.classList.add('down');
    key.classList.add('held');
    const [x, y] = offset(key), w = key.offsetWidth + 24;
    Object.assign(callout.style, { display: 'flex', left: Math.min(${sw} - 0.5 - w, Math.max(0.5, x - 12)) + 'px', top: y - 69 + 'px', width: w + 'px' });
    callout.textContent = kb.shift ? kb.pressed.toUpperCase() : kb.pressed;
  };
  const lensLook = ${JSON.stringify(glass.lens)};
  const glasses = [back, tabs, field, $('accessory')].map((el) => {
    const pane = document.createElement('div'), canvas = document.createElement('canvas');
    pane.className = 'pane';
    canvas.className = 'lens';
    pane.append(canvas);
    el.prepend(pane);
    return { el, pane, canvas };
  });
  const under = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const haze = ({ data, width, height }, cell, sigma, power) => {
    const softened = Float32Array.from({ length: 256 }, (_, v) => (v / 255) ** power);
    const [w, h] = [Math.ceil(width / cell), Math.ceil(height / cell)];
    const light = new Float32Array(3 * w * h), count = new Float32Array(w * h);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const from = 4 * (y * width + x), to = Math.floor(y / cell) * w + Math.floor(x / cell);
      count[to]++;
      for (let c = 0; c < 3; c++) light[3 * to + c] += softened[data[from + c]];
    }
    for (let i = 0; i < w * h; i++) for (let c = 0; c < 3; c++) light[3 * i + c] /= count[i];
    const r = Math.ceil(3 * sigma), kernel = Array.from({ length: 2 * r + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * sigma * sigma)));
    const total = kernel.reduce((a, b) => a + b);
    const pass = (from, across) => {
      const out = new Float32Array(from.length);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
        let sum = 0;
        for (let i = -r; i <= r; i++) {
          const at = across ? y * w + Math.min(w - 1, Math.max(0, x + i)) : Math.min(h - 1, Math.max(0, y + i)) * w + x;
          sum += kernel[i + r] * from[3 * at + c];
        }
        out[3 * (y * w + x) + c] = sum / total;
      }
      return out;
    };
    return { data: pass(pass(light, true), false), width: w, height: h, channels: 3 };
  };
  const sample = ({ data, width, height, channels }, x, y, color) => {
    const fx = Math.min(width - 1.001, Math.max(0, x - 0.5)), fy = Math.min(height - 1.001, Math.max(0, y - 0.5));
    const ix = fx | 0, iy = fy | 0, tx = fx - ix, ty = fy - iy;
    const p = channels * (iy * width + ix), q = p + channels * width;
    for (let c = 0; c < 3; c++) color[c] = (data[p + c] * (1 - tx) + data[p + channels + c] * tx) * (1 - ty) + (data[q + c] * (1 - tx) + data[q + channels + c] * tx) * ty;
    return color;
  };
  const backdrop = (x, y, w, h, res, view) => {
    Object.assign(under.canvas, { width: w, height: h });
    under.setTransform(res, 0, 0, res, -x * res, -y * res);
    const top = ${box.pageTop} - view.lift;
    if (view.lift > 0) under.drawImage(shot, 0, shot.naturalHeight - 1, shot.naturalWidth, 1, 0, top + ${page[1]} - 1, ${sw}, ${sh});
    under.drawImage(shot, 0, top, ${page[0]}, ${page[1]});
    if (view.fade > 0) {
      under.globalAlpha = view.fade;
      under.drawImage(fade, 0, top, ${page[0]}, ${page[1]});
    }
    if (view.caret && view.caret.opacity > 0) {
      under.globalAlpha = view.caret.opacity;
      under.fillStyle = view.caret.color;
      under.fillRect(view.caret.x, top + view.caret.y, ${phone.caret.width}, view.caret.height);
    }
    under.globalAlpha = 1;
    if (view.chin) {
      under.globalAlpha = view.chin.opacity;
      under.fillStyle = view.chin.color;
      under.fillRect(0, view.floor, ${sw}, ${sh} - view.floor);
    }
    const { width, height, data } = under.getImageData(0, 0, w, h);
    return { width, height, data, channels: 4 };
  };
  const shadeAt = (stops, depth) => {
    const next = stops.findIndex(([at]) => at >= depth);
    if (next < 0) return [0, 0];
    const [[a, ...from], [b, ...to]] = [stops[Math.max(0, next - 1)], stops[next]];
    return from.map((v, i) => lerp(v, to[i], b > a ? (depth - a) / (b - a) : 0));
  };
  const same = (a, b) => {
    const [before, now] = [a, b].map(({ data }) => new Uint32Array(data.buffer));
    return before.length === now.length && now.every((v, i) => v === before[i]);
  };
  const lens = (glass, view) => {
    const { el, pane, canvas } = glass;
    const box = el.getBoundingClientRect(), frame = screen.getBoundingClientRect(), style = getComputedStyle(el);
    if (!box.width || pane.style.opacity === '0' || style.visibility === 'hidden') return;
    const look = view.tone ? lensLook.dark : lensLook.light, { clear, shine, ring } = look, { rim } = lensLook;
    const s = k * devicePixelRatio, half = 0.5 / s;
    const [w, h] = [box.width / k, box.height / k], r = Math.min(w, h, 2 * parseFloat(style.borderRadius)) / 2;
    const [left, top] = [box.left, box.top].map((at) => Math.floor(at * devicePixelRatio - s));
    const [cw, ch] = [Math.ceil(box.right * devicePixelRatio + s) - left, Math.ceil(box.bottom * devicePixelRatio + s) - top];
    if (canvas.width !== cw || canvas.height !== ch) Object.assign(canvas, { width: cw, height: ch });
    const [x0, y0] = [left / devicePixelRatio - box.left, top / devicePixelRatio - box.top].map((at) => at / k);
    canvas.style.transform = 'translate(' + x0 + 'px,' + y0 + 'px) scale(' + 1 / s + ')';
    const [sx, sy] = [(box.left - frame.left) / k + x0, (box.top - frame.top) / k + y0];
    const reach = Math.ceil(3 * lensLook.haze.blur * s);
    const [before, above] = [Math.min(reach, Math.floor(sx * s)), Math.min(reach, Math.floor(sy * s))];
    const [after, below] = [Math.min(reach, Math.floor((${sw} - sx) * s) - cw), Math.min(reach, Math.floor((${sh} - sy) * s) - ch)];
    const page = backdrop(sx - before / s, sy - above / s, before + cw + after, above + ch + below, s, view);
    const shape = [w, h, r, x0, y0, sx, sy, look === lensLook.dark].join();
    if (glass.shape === shape && same(glass.page, page)) return;
    Object.assign(glass, { shape, page });
    const cell = Math.max(1, Math.round(${HAZE_CELL} * s)), mist = haze(page, cell, lensLook.haze.blur * s / cell, look.power);
    const rows = Array.from({ length: ch }, (_, j) => {
      const y = y0 + (j + 0.5) / s, [fromTop, fromBottom] = [shadeAt(look.top, Math.max(0, y)), shadeAt(look.bottom, Math.max(0, h - y))];
      return fromTop.map((v, i) => v + fromBottom[i]);
    });
    const lit = (depth) => { const d = Math.min(shine.width, Math.max(0, depth)); return d - d * d / (2 * shine.width); };
    const pixels = new ImageData(cw, ch), px = pixels.data;
    const deep = [0, 0, 0], near = [0, 0, 0], behind = [0, 0, 0], inked = [0, 0, 0];
    for (let j = 0; j < ch; j++) {
      for (let i = 0; i < cw; i++) {
        const u = x0 + (i + 0.5) / s - w / 2, v = y0 + (j + 0.5) / s - h / 2;
        const qx = Math.abs(u) - (w / 2 - r), qy = Math.abs(v) - (h / 2 - r);
        const ox = Math.max(qx, 0), oy = Math.max(qy, 0), outer = Math.hypot(ox, oy);
        let nx = 0, ny = 0;
        if (outer > 0) [nx, ny] = [(ox / outer) * Math.sign(u), (oy / outer) * Math.sign(v)];
        else if (qx > qy) nx = Math.sign(u);
        else ny = Math.sign(v);
        const facing = Math.abs(ny) ** 1.5, [cut] = w > h ? shadeAt(lensLook.corner, (w / 2 - Math.abs(u)) / r) : [0];
        const depth = r - outer - Math.min(Math.max(qx, qy), 0) - cut * r * Math.abs(ny);
        const line = Math.max(0, Math.min(0, depth + half) - Math.max(-ring.width, depth - half)) * s, cover = clamp(0.5 + depth * s);
        if (!line && !cover) continue;
        const [cx, cy] = [before + i + 0.5, above + j + 0.5], o = 4 * (j * cw + i);
        const shift = depth < rim.width * h ? rim.depth * h * (1 - Math.max(0, depth) / (rim.width * h)) ** 2 * s : 0;
        if (line) sample(page, cx, cy, behind);
        for (let c = 0; c < 3; c++) inked[c] = line * lerp(1, ring.top, facing) * (ring.strength - ring.fade * behind[c] / 255);
        const edge = Math.max(inked[0], inked[1], inked[2]);
        sample(page, cx - nx * shift, cy - ny * shift, near);
        sample(mist, cx / cell, cy / cell, deep);
        for (let c = 0; c < 3; c++) [near[c], deep[c]] = [near[c] / 255, deep[c] ** (1 / look.power)];
        const sharp = lumaOf(...near), soft = lumaOf(...deep), level = 255 * soft;
        const bright = look.body[0] + look.body[1] * level + look.body[2] * level * level + lerp(...rows[j], soft) + (1 - facing) * lerp(...shadeAt(look.side, Math.max(0, depth)), soft);
        const seen = clear.from + (bright - clear.from) * (clear.offset + sharp ** clear.power) / (clear.offset + soft ** clear.power);
        const glare = cover && shine.strength * (1 - shine.fade * soft) * facing * (lit(depth + half) - lit(depth - half)) * s / cover;
        const { color } = lensLook.haze, luma = lerp(sharp, soft, color), chroma = look.chroma * (1 + shine.tint * glare);
        for (let c = 0; c < 3; c++) px[o + c] = (clamp((seen + glare) / 255 + chroma * (lerp(near[c], deep[c], color) - luma)) * 255 * cover + behind[c] * (edge - inked[c])) / (cover + edge);
        px[o + 3] = 255 * (cover + edge);
      }
    }
    canvas.getContext('2d').putImageData(pixels, 0, 0);
  };
  const widthOf = (text, size) => {
    text.style.fontSize = size + 'px';
    return text.getBoundingClientRect().width / k;
  };
  const roomFor = (area, size) => (warning.textContent ? Math.max(bar.squeeze.host, area - widthOf(warning, size)) : area);
  const hostWidth = (size, usual) => widthOf(host, size) + bar.squeeze.slack * (usual - size) * host.textContent.length;
  const fitted = (usual, room, smallest) => {
    let size = usual;
    for (let i = 0; i < 8; i++) size *= Math.min(1, room / hostWidth(size, usual));
    return Math.max(smallest, size);
  };
  const evenPixels = (width) => 2 * Math.ceil(width * ${PHONE.density} / 2) / ${PHONE.density};
  const labelled = (address, insecure) => {
    if (label && label.address === address && label.insecure === insecure) return label;
    host.textContent = address;
    warning.textContent = insecure ? 'Not Secure — ' : '';
    const [open, folded] = [parseFloat(getComputedStyle(field).fontSize), ${safari.foldedSize}];
    const pill = Math.min(bar.folded.widest, evenPixels(widthOf(host, folded) + 2 * bar.folded.padding));
    const sizes = [[open, bar.open.text], [folded, pill - 2 * bar.folded.padding]].map(([size, area]) => fitted(size, roomFor(area, size), bar.squeeze.smallest * size));
    const whole = hostWidth(sizes[0], open) < roomFor(bar.open.text, open) + 0.01;
    return (label = { address, insecure, pill, open, folded, sizes, whole });
  };
  const write = (text, x, y, width, full, side) => {
    const over = full - width;
    const fade = over > 0.01 ? 'linear-gradient(to ' + side + ', transparent, #000 ' + Math.min(bar.squeeze.fade, over) + 'px)' : 'none';
    Object.assign(text.parentNode.style, { transform: 'translate(' + x + 'px,' + y + 'px)', width: width + 'px', maskImage: fade });
    text.style.transform = side === 'right' ? 'translateX(' + -over + 'px)' : 'none';
  };
  const pin = (icon, x, y, scale, opacity) => Object.assign(icon.style, { transform: 'translate(' + x + 'px,' + y + 'px) scale(' + scale + ') translate(-50%, -50%)', opacity });
  const fadeOut = (t, [from, to, power]) => (1 - clamp((t - from) / (to - from))) ** power;
  window.render = async ({ footage, caret: c, finger: t, dark, tone, lift, bar: fold, unfolds = false, keyboard: kb, address, insecure = false, back: history = 0, cap, chin }) => {
    const s = ${box.k} * devicePixelRatio;
    await Promise.all([show(shot, footage.src), paint(fit(band), footage.band, s)]);
    if (footage.fade) await Promise.all([show(fade, footage.fade.src), paint(fit(bandFade), footage.fade.band, s)]);
    fade.style.opacity = bandFade.style.opacity = footage.fade ? footage.fade.opacity : 0;
    screen.style.setProperty('--dark', dark);
    screen.style.setProperty('--tone', tone);
    scene.style.transform = 'translateY(' + (-lift * k) + 'px)';
    pageEnd.style.display = lift > 0 ? 'block' : 'none';
    if (lift > 0) {
      const ctx = fit(pageEnd);
      ctx.drawImage(shot, 0, shot.naturalHeight - 1, shot.naturalWidth, 1, 0, 0, ctx.canvas.width, ctx.canvas.height);
    }

    const { pill, open, folded, sizes, whole } = labelled(address, insecure);
    const rise = kb.up * kb.opacity, folds = Math.max(fold, rise), curve = unfolds ? bar.unfolding : bar.folding;
    const w = lerp(bar.open.width, pill, folds), h = lerp(bar.open.height, bar.folded.height, folds);
    const middle = lerp(lerp(bar.open.top + bar.open.height / 2, bar.folded.top + bar.folded.height / 2, fold), bar.typing - kb.rise + bar.folded.height / 2, rise);
    const place = (el, centre, width) => Object.assign(el.style, { transform: 'translate(' + (centre - width / 2) + 'px,' + (middle - h / 2) + 'px)', width: width + 'px', height: h + 'px', borderRadius: h / 2 + 'px' });
    place(field, ${sw / 2}, w);
    const small = Math.max(1 - fadeOut(fold, curve.label), rise), scale = h / bar.open.height;
    const usual = lerp(open, folded, small), ends = bar.open.before + bar.open.after;
    const tight = whole ? Math.max(small, (ends - w + hostWidth(sizes[1], usual)) / (ends - 2 * bar.folded.padding)) : small;
    const [before, after] = [bar.open.before, bar.open.after].map((at) => lerp(at, bar.folded.padding, tight));
    const area = w - before - after, lead = insecure ? widthOf(warning, usual) : 0;
    const full = hostWidth(Math.min(lerp(...sizes, small), whole ? fitted(usual, roomFor(area, usual), sizes[1]) : usual), usual);
    const seen = Math.min(full, insecure ? Math.max(bar.squeeze.host, area - lead) : area), led = Math.min(lead, area - seen);
    const start = Math.max(before, (w - led - seen) / 2), line = (h - host.offsetHeight) / 2 + bar.open.drop * scale;
    write(warning, start, line, led, lead, 'left');
    write(host, start + led, line, seen, full, 'right');
    const inside = Math.min(fadeOut(fold, curve.icons), 1 - rise);
    pin(menu, bar.icons.menu * scale, h / 2, scale, inside);
    pin(reload, w - bar.icons.reload * scale, h / 2, scale, inside);
    screen.style.setProperty('--history', history);
    for (const [el, side, shift] of [[back, -1, bar.icons.back], [tabs, 1, bar.icons.tabs]]) {
      place(el, ${sw / 2} + side * (w / 2 + bar.button), h);
      el.firstChild.style.opacity = Math.min(fadeOut(fold, curve.glass), 1 - rise);
      pin(el.lastChild, h / 2 + shift * scale, h / 2, scale, Math.min(fadeOut(fold, curve.buttons), 1 - rise));
    }

    keys.style.opacity = kb.opacity;
    keys.style.visibility = kb.up > 0 && kb.opacity > 0 ? 'visible' : 'hidden';
    if (kb.up > 0) drawKeyboard(kb);

    const caret = $('caret');
    caret.style.display = c && c.opacity > 0 ? 'block' : 'none';
    if (c) {
      const cw = Math.max(1, Math.round(${phone.caret.width} * k));
      Object.assign(caret.style, { left: Math.round(c.x * k) + 'px', top: Math.round(c.y * k) + 'px', width: cw + 'px', height: Math.round(c.height * k) + 'px', background: c.color, opacity: c.opacity });
    }
    finger.style.visibility = t ? 'visible' : 'hidden';
    if (t) Object.assign(finger.style, { opacity: t.opacity, transform: 'translate(' + t.x + 'px,' + t.y + 'px) scale(' + t.scale + ')' });
    const pageStop = onPixel(${pageFrom} + (lerp(${PHONE.innerHeight.open}, ${PHONE.innerHeight.folded}, fold) * ${pageTo - pageFrom}) / ${page[1]}, Math.floor);
    const floor = (pageStop - ${screenFrom}) / k;
    capBand.style.display = cap ? 'block' : 'none';
    if (cap) Object.assign(capBand.style, { background: cap.color, opacity: cap.opacity, transform: 'translateY(' + (pageStart - ${screenFrom}) + 'px)' });
    chinBand.style.display = chin ? 'block' : 'none';
    if (chin) Object.assign(chinBand.style, { background: chin.color, opacity: chin.opacity, transform: 'translateY(' + floor + 'px)' });
    const view = { lift, tone, fade: footage.fade ? footage.fade.opacity : 0, caret: c, chin, floor };
    for (const glass of glasses) lens(glass, view);
  };
</script>`;
}
