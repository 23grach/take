import { launchBrowser } from './browser-binary.ts';

export async function drawSheet(html: string, width: number, out: string): Promise<void> {
  const browser = await launchBrowser();
  try {
    const page = await browser.newPage({ viewport: { width, height: 600 } });
    await page.setContent(html);
    await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode())));
    await page.screenshot({ path: out, fullPage: true, type: 'jpeg', quality: 88 });
  } finally {
    await browser.close();
  }
}
