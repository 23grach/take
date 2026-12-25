import type { Page } from 'playwright-core';
import { elementAt, holds, parentOf, withHelpers } from './page-function.ts';
import { rootsIn } from './roots.ts';

interface Unfinished {
  kind: 'loading' | 'missing';
  words: string;
}

function placeholderWords(): Unfinished | null {
  const loading = /^(still )?(loading|initiali[sz]ing|please wait|just a (moment|second)|one moment|wird geladen|lädt|laden|chargement|cargando|carregando|caricamento|ładowanie|wczytywanie|laster|læser|läser in|ladataan|načítání|yükleniyor|загрузка|загружа|завантаження|読み込み中|加载中|載入中|로딩|جار[يٍ]? التحميل).{0,30}$/i;
  const missing = /\b(not found|could ?n.t (be )?(found|find|load)|can.t (seem to )?find|cannot (be found|find)|does ?n.t exist|no longer (exists|available)|something went wrong|an error occurred|failed to load|nicht gefunden|introuvable|no encontrad[oa])\b/i;
  const part = 'a, button, nav, li, code, pre, option, td, input, textarea, [role=button], [role=link], [role=option], [role=listitem], [role=cell]';
  const seen = (el: Element) => {
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const { x, y, width, height } = el.getBoundingClientRect();
    const [cx, cy] = [x + width / 2, y + height / 2];
    if (width < 20 || height < 8 || cx < 0 || cx > innerWidth || cy < 0 || cy > innerHeight) return false;
    const top = elementAt(cx, cy);
    return !!top && (holds(el, top) || holds(top, el));
  };
  const found: Unfinished[] = [];
  for (const root of rootsIn(document)) {
    const walker = document.createTreeWalker(root === document ? document.body : root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const words = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
      const el = node.parentElement;
      if (!el || words.length < 4 || words.length > 90) continue;
      const unfinished = loading.test(words);
      if (!unfinished && !(missing.test(words) && parseFloat(getComputedStyle(el).fontSize) >= 16)) continue;
      if (el.closest('script, style, noscript') || el.closest(part) || !seen(el)) continue;
      found.push({ kind: unfinished ? 'loading' : 'missing', words });
    }
  }
  return found.find(({ kind }) => kind === 'loading') ?? found[0] ?? null;
}

const read = withHelpers(placeholderWords, rootsIn, elementAt, holds, parentOf);

export const unfinishedWords = (page: Page): Promise<Unfinished | null> => page.evaluate(read).catch(() => null);

export function unfinishedNote({ kind, words }: Unfinished, which: 'first' | 'last'): string {
  const said = `the ${which} picture says ${JSON.stringify(words)}`;
  if (kind === 'missing') return `${said}: check the address, and what the page needs before it shows its content`;
  return which === 'first' ? `${said}: name something only the finished page shows in "ready", e.g. "ready": { "visible": { "role": "heading", "name": "…" } }` : `${said}: give the step before it a "waitFor" with what shows when that is done`;
}
