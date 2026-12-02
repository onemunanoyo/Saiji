import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

export async function withBrowser(run, outputDirectories = ['logs']) {
  await Promise.all(outputDirectories.map(path => mkdir(path, { recursive: true })));
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9227');
  const pages = [];
  try {
    const context = browser.contexts()[0];
    const newPage = async (fixture) => {
      const page = await context.newPage();
      pages.push(page);
      if (fixture) {
        await page.route('https://www.youtube.com/**', route => route.fulfill({
          contentType: 'text/html; charset=utf-8',
          body: '<html><body>' + fixture + '</body></html>',
        }));
      }
      return page;
    };
    await run(context, newPage);
  } finally {
    await Promise.allSettled(pages.filter(page => !page.isClosed()).map(page => page.close()));
    // For a connected browser, Playwright closes this connection only.
    await browser.close();
  }
}
