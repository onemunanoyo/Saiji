import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

const DEFAULT_ENDPOINT = 'http://127.0.0.1:9227';

export function cdpEndpoint(env = process.env) {
  return env.SAIJI_CDP_ENDPOINT?.trim() || DEFAULT_ENDPOINT;
}

/**
 * A CDP endpoint may point at an everyday browser profile. Require an explicit
 * acknowledgement before the tools create pages, rewrite settings or toggle
 * offline mode in that browser.
 */
export function assertConfirmedTarget(env = process.env) {
  if (env.SAIJI_CDP_CONFIRM === '1') return;
  throw new Error(
    `Refusing to attach to ${cdpEndpoint(env)}. Start a dedicated browser with a temporary ` +
    `--user-data-dir and --remote-debugging-port=9227, then set SAIJI_CDP_CONFIRM=1 to confirm ` +
    `it is not your everyday browser.`,
  );
}

export async function withBrowser(run, outputDirectories = ['logs'], env = process.env) {
  assertConfirmedTarget(env);
  await Promise.all(outputDirectories.map(path => mkdir(path, { recursive: true })));
  const browser = await chromium.connectOverCDP(cdpEndpoint(env));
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
