import { unescape } from 'node:querystring';
import { domainToUnicode } from 'node:url';
import type { WebTarget } from './format.ts';

export function isLocalUrl(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.test') || host === '[::1]' || host === '0.0.0.0'
    || /^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^172\.(1[6-9]|2\d|3[01])\./.test(host);
}

export function shownUrl(url: string): string {
  if (!sitePassword(url)) return url;
  const u = new URL(url);
  u.username = u.password = '';
  return u.href;
}

export interface SitePassword {
  username: string;
  password: string;
  origin: string;
}

export function sitePassword(url: string): SitePassword | undefined {
  const { username, password, origin } = new URL(url);
  return username || password ? { username: unescape(username), password: unescape(password), origin } : undefined;
}

export function addressWarning(target: WebTarget): string | undefined {
  const phone = target.device === 'phone';
  if ((phone ? target.address : target.address !== undefined) || target.frame === 'plain' || target.focus || !isLocalUrl(target.url)) return undefined;
  if (phone) return `no address: the address bar will show "${new URL(target.url).hostname}", where the app runs. Add the product's domain as target.address, e.g. "boards.app"`;
  return `no address: the app runs at ${new URL(target.url).host}, which isn't shown, so the address bar will be blank. Add the product's domain as target.address, e.g. "boards.app"`;
}

const siteOf = (url: string) => safariHost(new URL(url).hostname);

export function shownAddress(target: WebTarget): string {
  if (target.address !== undefined) return target.address;
  return isLocalUrl(target.url) ? '' : siteOf(target.url);
}

export function followedAddress(shown: string, firstUrl: string, url: string): string {
  if (siteOf(url) !== siteOf(firstUrl) && !isLocalUrl(url)) return siteOf(url);
  return new URL(url).pathname === new URL(firstUrl).pathname ? shown : shown.split('/')[0];
}

const READABLE = ['Common', 'Inherited', 'Latin', 'Han', 'Hiragana', 'Katakana', 'Hangul', 'Bopomofo', 'Arabic', 'Armenian', 'Canadian_Aboriginal', 'Devanagari', 'Gujarati', 'Gurmukhi', 'Hebrew', 'Tamil', 'Thai', 'Yi'];
const readable = new RegExp(`^[${READABLE.map((script) => `\\p{Script=${script}}`).join('')}]+$`, 'u');
const readableCyrillic = /^[\p{Script=Cyrillic}\d.-]+\.(рф|бел|укр|срб|мкд|мон|бг|қаз)$/u;

export function safariHost(address: string): string {
  const host = address.split('/')[0].replace(/:\d+$/, '').replace(/^(www|m)\.(?=[^.]+\.)/, '');
  const letters = host.includes('xn--') ? domainToUnicode(host) : host;
  return readable.test(letters) || readableCyrillic.test(letters) ? letters : host;
}

export function safariNotSecure(shown: string, url: string): boolean {
  const { protocol, hostname } = new URL(url);
  return protocol === 'http:' && !isLocalUrl(url) && safariHost(shown) === safariHost(hostname);
}
