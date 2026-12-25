import { isLocalUrl, shownUrl, type SitePassword } from '../../take/address.ts';

const UNREACHABLE = /^ERR_(CONNECTION_REFUSED|CONNECTION_TIMED_OUT|TIMED_OUT|NAME_NOT_RESOLVED|ADDRESS_UNREACHABLE|INTERNET_DISCONNECTED)$/;

export function askedForPassword(url: string, given?: SitePassword): string {
  const { protocol, host, pathname, origin } = new URL(url);
  if (given?.origin === origin) return `${url} didn't accept the user name and password in the take's address; check them in target.url`;
  return `${url} asks for a user name and password in the browser's own prompt, which Take can't fill in. Film a copy without the prompt (the app on your computer, for example), or add them to target.url yourself: ${protocol}//name:password@${host}${pathname}. They never show in the video, but they stay in the take, so keep that file private`;
}

export function refusedToOpen(url: string, status: number): string {
  const answered = `${url} answered with error ${status}`;
  if (isLocalUrl(url) || ![401, 403, 429].includes(status)) return `${answered}; check the address and that the app is running`;
  return `${answered}, so the site doesn't let Take in. Open the address in your own browser: if it shows there without signing in, the site blocks automated browsers and Take can't film it`;
}

export function openProblem(url: string, error: string, waitedSeconds: number): string {
  const shown = shownUrl(url);
  const code = /net::(ERR_\w+)/.exec(error)?.[1] ?? '';
  if (/^page\.goto: Timeout /.test(error)) return `${shown} sent no page within ${waitedSeconds} s; check that it opens in a browser. A busy site or an app that is still starting often answers on a second try`;
  if (UNREACHABLE.test(code)) return isLocalUrl(url) ? `nothing answers at ${shown}. Is the app running?` : `nothing answers at ${shown}. Check the address and the internet connection`;
  if (code.startsWith('ERR_CERT_')) return `${shown} has a security certificate the browser doesn't accept (${code}), so visitors get a warning instead of the page. Fix the certificate, or film the app on your computer: there Take accepts a self-signed one`;
  if (code === 'ERR_SSL_PROTOCOL_ERROR') return `${shown} doesn't answer over https. Try the same address with http://`;
  if (code === 'ERR_UNSAFE_PORT') return `browsers refuse to open port ${new URL(url).port}. Run the app on another port, e.g. 3000, and change target.url`;
  return `couldn't open ${shown} (${code || error.split('\n')[0]}). Check that it opens in a browser on this computer`;
}
