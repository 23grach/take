import type { Page } from 'playwright-core';
import type { Target } from '../../take/format.ts';
import { installCssHandles } from './css-handle.ts';
import { matches } from './targets.ts';

const NAMED = ['button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'treeitem', 'combobox', 'textbox', 'searchbox', 'slider', 'heading'];
const LISTED = 2;

const UNLABELLED: Record<string, string> = {
  checkbox: 'input[type=checkbox], [role=checkbox]',
  radio: 'input[type=radio], [role=radio]',
  switch: '[role=switch]',
  textbox: 'input:not([type]), input[type=text], input[type=email], input[type=tel], input[type=url], textarea, [role=textbox], [contenteditable=true]',
  searchbox: 'input[type=search], [role=searchbox]',
  combobox: 'select, [role=combobox]',
};

const nameIn = (t: Target) => ('role' in t ? t.name : 'label' in t ? t.label : 'placeholder' in t ? t.placeholder : 'text' in t ? t.text : undefined);

function onlyOneBeside(el: Element, selector: string): string | null {
  for (let around: Element | null = el, up = 0; around && up < 5; around = around.parentElement, up++) {
    const found = around.querySelectorAll(selector);
    if (found.length > 1) return null;
    if (found.length) return (globalThis as unknown as { __takeUniqueSelector: (el: Element) => string | null }).__takeUniqueSelector(found[0]);
  }
  return null;
}

async function besideTheWords(page: Page, role: string, name: string): Promise<string | undefined> {
  if (!(role in UNLABELLED)) return undefined;
  await installCssHandles(page);
  const words = page.getByText(name).filter({ visible: true }).first();
  const css = (await words.count()) ? await words.evaluate(onlyOneBeside, UNLABELLED[role]) : null;
  return css ? `. The ${role} beside "${name}" has no name of its own: use ${JSON.stringify({ css })}` : undefined;
}

export async function nearMisses(page: Page, t: Target): Promise<string> {
  const name = nameIn(t);
  if (!name) return '';
  const role = 'role' in t ? t.role : undefined;
  const exact = 'exact' in t && t.exact ? { exact: true } : {};
  const others = await Promise.all(NAMED.filter((other) => other !== role).map(async (other) => {
    const target = { role: other, name, ...exact };
    return { other, target, total: (await matches(page, target)).total };
  }));
  const found = others.filter(({ total }) => total).slice(0, LISTED);
  if (!found.length) return (role && (await besideTheWords(page, role, name))) || '';
  const [{ other, total }] = found;
  if (found.length === 1 && total > 1) return `. There are ${total} on the page with the role "${other}" and that name`;
  return `. There is ${found.map(({ other, target }) => `${/^[aeiou]/.test(other) ? 'an' : 'a'} ${other} with that name: use ${JSON.stringify(target)}`).join(', or ')}`;
}
