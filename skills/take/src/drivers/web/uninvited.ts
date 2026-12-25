import type { ElementHandle, Frame, Page } from 'playwright-core';
import type { Take, Target } from '../../take/format.ts';
import { installCssHandles } from './css-handle.ts';
import type { Box } from './events.ts';
import { elementAt, holds, parentOf, withHelpers } from './page-function.ts';
import { acrossReload } from './new-document.ts';
import { answered, atOnce, matches, shownFrames } from './targets.ts';

interface Button {
  role: 'button' | 'link';
  name: string;
  css: () => Promise<string | null>;
}

interface Words {
  text: string;
  marks: string;
  buttons: { role: Button['role']; name: string }[];
}

interface Standing {
  box: Box;
  within: number[];
  floats: boolean;
}

interface Layer extends Standing {
  text: string;
  marks: string;
  buttons: Button[];
}

const LOOK_EVERY_PX = 40;
const FIRST_WORDS = 500;
const SMALL_PART_WORDS = 1200;

function deep(el: Element, selector: string): Element[] {
  const roots: (Element | ShadowRoot)[] = el.shadowRoot ? [el, el.shadowRoot] : [el];
  return roots.flatMap((root) => [...root.querySelectorAll(selector), ...[...root.querySelectorAll('*')].filter((e) => e.shadowRoot).flatMap((host) => deep(host, selector))]);
}

function buttonsIn(el: Element): Element[] {
  const pressed = 'button, a[href], [role=button], input[type=button], input[type=submit]';
  const shown = (e: Element) => {
    const { width, height } = e.getBoundingClientRect();
    return width > 1 && height > 1 && e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  return [...(el.matches(pressed) ? [el] : []), ...deep(el, pressed)].filter(shown).slice(0, 40);
}

function wordsIn(el: Element): Words {
  const tidy = (text: string) => text.replace(/\s+/g, ' ').trim();
  const labelled = (e: Element) => e.getAttribute('aria-labelledby')?.split(/\s+/).map((id) => (e.getRootNode() as Document).getElementById(id)?.textContent ?? '').join(' ');
  const inShadows = [el, ...deep(el, '*')].flatMap((e) => [...(e.shadowRoot?.children ?? [])]);
  return {
    text: tidy([el, ...inShadows].map((e) => (e as HTMLElement).innerText ?? '').join(' ')),
    marks: [el, ...deep(el, 'iframe')].flatMap((e) => ['id', 'class', 'aria-label', 'title', 'src'].map((a) => e.getAttribute(a) ?? '')).join(' '),
    buttons: buttonsIn(el).map((e) => ({
      role: e.matches('a[href]:not([role=button])') ? 'link' : 'button',
      name: tidy(e.getAttribute('aria-label') || labelled(e) || (e as HTMLElement).innerText || (e as HTMLInputElement).value || e.getAttribute('title') || ''),
    })),
  };
}

function standingOver(every: number): (Standing & Words & { el: Element })[] {
  interface Seen {
    floats: boolean;
    small: boolean;
    bar: boolean;
  }
  const seen = new Map<Element, Seen>();
  const see = (el: Element): Seen => {
    const known = seen.get(el);
    if (known) return known;
    const { position, zIndex } = getComputedStyle(el);
    const { width, height, top } = el.getBoundingClientRect();
    const now = {
      floats: position === 'fixed' || position === 'sticky' || (position === 'absolute' && Number(zIndex) > 0) || el.matches('dialog[open]'),
      small: width * height < innerWidth * innerHeight * 0.6,
      bar: width > innerWidth * 0.6 && height < innerHeight * 0.45 && top + scrollY < 300,
    };
    seen.set(el, now);
    return now;
  };
  const hits = new Map<Element, [number, number, number, number]>();
  for (let y = every / 2; y < innerHeight; y += every)
    for (let x = every / 2; x < innerWidth; x += every) {
      const chain: Element[] = [];
      for (let el = elementAt(x, y); el && el !== document.body && el !== document.documentElement; el = parentOf(el)) chain.push(el);
      const edge = chain.findIndex((el) => see(el).floats);
      const smallPart = edge >= 0 && see(chain[edge]).small ? edge : -1;
      chain.forEach((el, i) => {
        if (i > smallPart && !see(el).floats && !see(el).bar) return;
        const [l, t, r, b] = hits.get(el) ?? [x, y, x, y];
        hits.set(el, [Math.min(l, x), Math.min(t, y), Math.max(r, x), Math.max(b, y)]);
      });
    }
  const found = [...hits.keys()].filter((el) => (el.textContent ?? '').length < 20_000 && (el.shadowRoot || el.matches('iframe') || el.querySelector('iframe, button, a[href], [role=button], input') || el.matches('button, a[href], [role=button]') || deep(el, 'button').length));
  return found.map((el) => {
    const [l, t, r, b] = hits.get(el)!;
    return { el, box: { x: l - every / 2, y: t - every / 2, width: r - l + every, height: b - t + every }, within: found.flatMap((o, i) => (o !== el && holds(o, el) ? [i] : [])), floats: found.some((o) => see(o).floats && holds(o, el)), ...wordsIn(el) };
  });
}

const readLayers = withHelpers(standingOver, elementAt, parentOf, holds, deep, buttonsIn, wordsIn);
const readFrame = withHelpers(() => wordsIn(document.body), deep, buttonsIn, wordsIn);
const layersAround = withHelpers((layers: { el: Element }[], holder: Element) => layers.flatMap(({ el }, i) => (holds(el, holder) ? [i] : [])), holds, parentOf);
const selectorOf = withHelpers((layers: { el: Element }[], [layer, button]: [number, number]) => {
  const el = buttonsIn(layers[layer].el)[button];
  return el?.getRootNode() === document ? (globalThis as unknown as { __takeUniqueSelector: (el: Element) => string | null }).__takeUniqueSelector(el) : null;
}, deep, buttonsIn);

async function readPage(page: Page): Promise<Layer[]> {
  await installCssHandles(page);
  const found = await page.evaluateHandle(readLayers, LOOK_EVERY_PX);
  const read = await found.evaluate((all) => all.map(({ el: _, ...layer }) => layer));
  const layers = read.map((layer, i): Layer => ({ ...layer, buttons: layer.buttons.map((button, j) => ({ ...button, css: () => found.evaluate(selectorOf, [i, j] as [number, number]) })) }));
  const embedded = async (frame: Frame) => {
    let outer = frame;
    for (let above = outer.parentFrame(); above && above !== page.mainFrame(); above = outer.parentFrame()) outer = above;
    const around = await found.evaluate(layersAround, (await outer.frameElement()) as ElementHandle<Element>);
    return around.length ? { around, words: await frame.evaluate(readFrame) } : undefined;
  };
  for (const frame of await shownFrames(page)) {
    const inside = await answered(embedded(frame), undefined);
    for (const i of inside?.around ?? []) {
      const [layer, { text, marks, buttons }] = [layers[i], inside!.words];
      layers[i] = { ...layer, text: `${layer.text} ${text}`.trim(), marks: `${layer.marks} ${marks}`, buttons: [...layer.buttons, ...buttons.map((button) => ({ ...button, css: async () => null }))] };
    }
  }
  return layers;
}

const REFUSE = /reject|refuse|decline|\bdeny\b|disagree|do not (accept|allow|consent)|don.t (accept|allow)|opt out|(only|strictly) .{0,12}(necessary|essential|required)|(necessary|essential|required)( cookies)? only|without accepting|ablehnen|verweigern|nur .{0,12}(notwendig|erforderlich|essenziell)|refuser|sans accepter|rechazar|solo .{0,10}neces|rifiuta|senza accettare|recusar|rejeitar|apenas .{0,10}necess|weiger|alleen .{0,10}(noodzakelijk|functione)|avvis|afvis|neka|(endast|bara|kun) .{0,10}n[öø]dv|hylkää|vain välttäm|odrzuć|odmów|tylko niezb|odmítnout|отклонить|отказаться|только необходимые|відхилити|reddet|拒否|拒绝|拒絕|거부|رفض/i;
const COSTS = /subscri|\bpay|\bbuy|purchase|sign up|register|log ?in|sign in|abonn|bezahl|zahlen|kaufen|registrier|s.inscrire|payer|suscri|pagar|abbona|iscri|paga|assin|betal|prenumer|tilmeld|registrer|tilaa|maksa|subskryb|zapła|kup|předplat|подпис|оплат|передплат|abone|購読|支払|订阅|訂閱|付费|付費|구독|결제|اشترك|ادفع|الدفع/i;
const ACCEPT = /accept|agree|\ballow\b|got it|\bok(ay)?\b|understand|akzeptier|zustimm|einverstanden|autoriser|d.accord|aceptar|acepto|permitir|accett|consenti|aceitar|concordo|akkoord|toestaan|godkänn|tillåt|godta|tillad|tillat|hyväksy|akceptuj|zgadzam|přijmout|souhlas|принять|принимаю|соглас|разрешить|прийняти|kabul|同意|許可|接受|동의|허용|수락|موافق|أوافق|قبول|السماح/i;
const CLOSE = /close|dismiss|\bhide\b|not now|no,? thanks|\bstay\b|remain|^[×✕✖x]$|schließen|fermer|cerrar|chiudi|fechar|sluit|stäng|lukk?|sulje|zamknij|zavřít|закрыть|закрити|kapat|閉じる|关闭|關閉|닫기|إغلاق/i;
const COOKIES = /cookie|we value your privacy|before you continue|куки|кукі|クッキー|쿠키|كوكيز|ملفات تعريف الارتباط|eväst|informasjonskaps|ciastecz|çerez/i;
const CONSENT_MARKS = /cookie[-_ ]?(banner|bar|consent|notice|wall|popup|modal|overlay|dialog|law|message)|gdpr|onetrust|cookiebot|didomi|usercentrics|truste|trustarc|sp_message|qc-cmp|klaro|osano|iubenda|consent[-_ ]?(banner|manager|modal|dialog|wall|popup|bar)/i;
const COUNTRY = /looks? like you.{0,4}(re| are) in |(viewing|visiting|browsing|shopping) .{0,30}(website|site|store|version)|country or region|(another|your|different) (country|region|location)|(choose|select|confirm) (a|your) (country|region|location)|(andet|annet|annat|ander|anderes|autre|otro|altro|outro|inny|другую) .{0,12}(land|region|pays|país|paese|kraj|страну)/i;
const COUNTRY_MARKS = /country or region|(country|region|geo|locale)[-_ ]?(selector|switch|banner|ribbon|redirect|popup|modal|notice)/i;
const CHAT = /intercom|drift-|zendesk|zopim|crisp-|hubspot|livechat|live chat|tawk|tidio|freshchat|freshworks|gorgias|olark|helpscout|chat[-_ ]?(widget|button|launcher|bubble|bot)|\bchat\b/i;

type Kind = 'cookie window' | 'country bar' | 'chat button';

function kindsOf(layer: Layer, screen: [number, number]): Kind[] {
  const { text, marks, buttons, floats, box } = layer;
  if (!buttons.length || (!floats && text.length > SMALL_PART_WORDS)) return [];
  const start = text.slice(0, FIRST_WORDS);
  const named = (what: RegExp) => buttons.some(({ name }) => what.test(name));
  const kinds: Kind[] = [];
  if ((COOKIES.test(start) || (floats && CONSENT_MARKS.test(marks))) && (named(REFUSE) || named(ACCEPT))) kinds.push('cookie window');
  if (text.length < SMALL_PART_WORDS && (COUNTRY.test(start) || (COUNTRY_MARKS.test(marks) && text.length > 40 && named(CLOSE)))) kinds.push('country bar');
  const inCorner = box.width < screen[0] * 0.5 && box.y > screen[1] * 0.5 && box.width * box.height < screen[0] * screen[1] * 0.15;
  if (floats && inCorner && text.length < FIRST_WORDS && (named(CHAT) || (!kinds.length && CHAT.test(marks)))) kinds.push('chat button');
  return kinds;
}

function placeOf({ x, y, width, height }: Box, [w, h]: [number, number]): string {
  if (width > w * 0.7 && height > h * 0.7) return 'over the whole screen';
  const down = y + height / 2 < h * 0.4 ? 'top' : y + height / 2 > h * 0.6 ? 'bottom' : 'middle';
  if (width > w * 0.7) return down === 'middle' ? 'across the middle' : `along the ${down}`;
  const across = x + width / 2 < w * 0.4 ? 'left' : x + width / 2 > w * 0.6 ? 'right' : 'centre';
  return down === 'middle' && across === 'centre' ? 'in the middle' : `at the ${down} ${across}`;
}

async function targetFor(page: Page, { role, name, css }: Button): Promise<Target | undefined> {
  if (name) for (const way of [{ role, name }, { role, name, exact: true }]) if ((await matches(page, way)).total === 1) return way;
  const selector = await css();
  return selector ? { css: selector } : undefined;
}

const isOnTop = withHelpers((el: Element) => {
  const r = el.getBoundingClientRect();
  const top = elementAt(r.x + r.width / 2, r.y + r.height / 2);
  return !!top && holds(el, top);
}, elementAt, holds, parentOf);

async function usedByAStep(page: Page, take: Take, { box }: Layer): Promise<boolean> {
  for (const step of take.steps) {
    if (!('target' in step) || !step.target || Array.isArray(step.target)) continue;
    const { loc, total } = await matches(page, step.target);
    const at = total === 1 ? await atOnce(loc, (el) => el.boundingBox()) : null;
    if (!at) continue;
    const [x, y] = [at.x + at.width / 2, at.y + at.height / 2];
    if (x > box.x && x < box.x + box.width && y > box.y && y < box.y + box.height && (await atOnce(loc, (el) => el.evaluate(isOnTop)))) return true;
  }
  return false;
}

async function wayOut(page: Page, kind: Kind, around: Layer[]): Promise<Target | undefined> {
  const words = kind === 'cookie window' ? REFUSE : CLOSE;
  for (const { buttons } of around)
    for (const button of buttons.filter(({ name }) => words.test(name) && !COSTS.test(name))) {
      const target = await targetFor(page, button);
      if (target) return target;
    }
  return undefined;
}

function advice(kind: Kind, buttons: Button[], target?: Target): string {
  if (target) return `To keep it out, add to "setup": ${JSON.stringify({ do: 'click', target, optional: true })}`;
  if (kind === 'chat button') return 'It has no button that closes it: open the app with the chat switched off, or tell the user it is in the video';
  const names = [...new Set(buttons.toSorted((a, b) => a.role.localeCompare(b.role)).map(({ name }) => name).filter(Boolean))].slice(0, 5).map((name) => JSON.stringify(name.slice(0, 60)));
  return `It has no button that ${kind === 'cookie window' ? 'refuses at once and for free' : 'closes it by name'}${names.length ? ` (it has ${names.join(', ')})` : ''}: close it in "setup" in as many clicks as it takes`;
}

export function watchUninvited(page: Page, take: Take) {
  const known = new Map<Kind, string | undefined>();
  return {
    async look(since: string): Promise<void> {
      const { viewport } = take.target;
      const layers = await acrossReload(page, () => readPage(page));
      const kinds = layers.map((layer) => kindsOf(layer, viewport));
      for (const [i, layer] of layers.entries())
        for (const kind of kinds[i]) {
          if (known.has(kind) || layers.some((inner, j) => kinds[j].includes(kind) && inner.within.includes(i))) continue;
          const outer = layer.within.filter((j) => kinds[j].every((k) => k === kind)).sort((a, b) => layers[b].within.length - layers[a].within.length);
          const target = await wayOut(page, kind, [layer, ...outer.map((j) => layers[j])]);
          const whole = outer.findLast((j) => kinds[j].includes(kind));
          const { buttons } = whole === undefined ? layer : layers[whole];
          known.set(kind, (await usedByAStep(page, take, layer)) ? undefined : `a ${kind} stands ${placeOf(layer.box, viewport)} ${since}. ${advice(kind, buttons, target)}`);
        }
    },
    notes: () => [...known.values()].filter((note) => note !== undefined),
  };
}
