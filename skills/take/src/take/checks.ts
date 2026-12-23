import { closest } from './closest.ts';
import type { Condition, Target } from './format.ts';

export const TARGET_KINDS = ['role', 'label', 'text', 'placeholder', 'css'] as const;

const ROLES = 'alert alertdialog application article banner blockquote button caption cell checkbox code columnheader combobox complementary contentinfo definition deletion dialog directory document emphasis feed figure form generic grid gridcell group heading img insertion link list listbox listitem log main marquee math menu menubar menuitem menuitemcheckbox menuitemradio meter navigation none note option paragraph presentation progressbar radio radiogroup region row rowgroup rowheader scrollbar search searchbox separator slider spinbutton status strong subscript superscript switch tab table tablist tabpanel term textbox time timer toolbar tooltip tree treegrid treeitem'.split(' ');

export const CONDITION_KINDS = ['text', 'visible', 'hidden'] as const;

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
export const show = (v: unknown) => (typeof v === 'string' ? `"${v}"` : JSON.stringify(v));

export class Checks {
  errors: string[] = [];

  fail(path: string, msg: string) {
    this.errors.push(`${path}: ${msg}`);
  }

  onlyKeys(o: Obj, path: string, allowed: readonly string[], belongs: (key: string) => string | undefined = () => undefined) {
    for (const k of Object.keys(o).filter((key) => !allowed.includes(key))) {
      const [place, near] = [belongs(k), closest(k, allowed)];
      this.fail(path ? `${path}.${k}` : k, place ? `belongs ${place}` : `unknown field${near ? ` (did you mean "${near}"?)` : ''}`);
    }
  }

  text(o: Obj, key: string, path: string): string | undefined {
    if (!(key in o)) return void this.fail(path, `missing "${key}"`);
    if (!isText(o[key])) return void this.fail(`${path}.${key}`, `must be non-empty text, got ${show(o[key])}`);
    return o[key] as string;
  }

  optText(o: Obj, key: string, path: string) {
    if (key in o && !isText(o[key])) this.fail(`${path}.${key}`, `must be non-empty text, got ${show(o[key])}`);
  }

  optBool(o: Obj, key: string, path: string) {
    if (key in o && typeof o[key] !== 'boolean') this.fail(`${path}.${key}`, `must be true or false, got ${show(o[key])}`);
  }

  positive(o: Obj, key: string, path: string, fallback?: number): number | undefined {
    if (!(key in o)) {
      if (fallback === undefined) this.fail(path, `missing "${key}"`);
      return fallback;
    }
    const v = o[key];
    if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) {
      this.fail(`${path}.${key}`, `must be a number above 0, got ${show(v)}`);
      return undefined;
    }
    return v;
  }

  target(v: unknown, path: string): Target | undefined {
    if (!isObj(v)) return void this.fail(path, `must be an object such as { "role": "button", "name": "Save" }, got ${show(v)}`);
    const kinds = TARGET_KINDS.filter((k) => k in v);
    if (kinds.length !== 1) {
      this.fail(path, `give exactly one of ${TARGET_KINDS.join(', ')}${kinds.length ? ` (got ${kinds.join(' and ')})` : ''}`);
      this.onlyKeys(v, path, [...TARGET_KINDS, 'name', 'exact']);
      return undefined;
    }
    const [kind] = kinds;
    this.onlyKeys(v, path, kind === 'role' ? ['role', 'name', 'exact'] : kind === 'css' ? ['css'] : [kind, 'exact']);
    this.text(v, kind, path);
    if (kind === 'role') {
      if (isText(v.role) && !ROLES.includes(v.role)) {
        const near = closest(v.role, ROLES);
        this.fail(`${path}.role`, `there is no role "${v.role}"${near ? `; use "${near}"` : '. The outline of the page names the role of everything on it'}`);
      }
      this.optText(v, 'name', path);
    }
    this.optBool(v, 'exact', path);
    return v as Target;
  }

  spot(v: unknown, path: string) {
    if (!Array.isArray(v)) return void this.target(v, path);
    if (v.length !== 2 || !v.every((n) => typeof n === 'number' && Number.isFinite(n)))
      return void this.fail(path, `must be a target such as { "role": "button", "name": "Card" } or a point [x, y] in pixels, e.g. [600, 400], got ${show(v)}`);
  }

  condition(v: unknown, path: string): Condition | undefined {
    if (!isObj(v)) return void this.fail(path, `must be { "text": … }, { "visible": target } or { "hidden": target }, got ${show(v)}`);
    const given = CONDITION_KINDS.filter((k) => k in v);
    if (given.length !== 1) {
      this.fail(path, `give exactly one of ${CONDITION_KINDS.join(', ')}${given.length ? ` (got ${given.join(' and ')})` : ''}`);
      return undefined;
    }
    this.onlyKeys(v, path, given[0] === 'text' ? ['text', 'exact'] : given);
    if (given[0] === 'text') this.target(v, path);
    else this.target(v[given[0]], `${path}.${given[0]}`);
    return v as Condition;
  }
}
