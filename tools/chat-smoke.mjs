/**
 * Local, network-free end-to-end smoke test for the chat filters.
 *
 * The extension only runs on youtube.com / twitch.tv origins, so this harness
 * keeps those origins and fulfills every document from tools/fixtures. No
 * request reaches YouTube or Twitch. Run `npm run build` first.
 *
 * Set SAIJI_CHROME to a full Chrome/Chromium binary when Playwright's default
 * headless shell is used (the shell cannot load MV3 extensions).
 */
import { runChatFlow } from './chat-flow.mjs';
import { chromium } from 'playwright';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const extensionPath = join(root, 'dist');
const fixtureDir = join(root, 'tools', 'fixtures');
const sleep = ms => new Promise(done => setTimeout(done, ms));

try {
  await readFile(join(extensionPath, 'manifest.json'));
} catch {
  console.error('[saiji] dist/manifest.json is missing; run `npm run build` first');
  process.exit(1);
}

const fixtures = Object.fromEntries(await Promise.all(
    ['youtube-normal', 'youtube-live', 'youtube-live-chat', 'twitch-chat']
        .map(async name => [name, await readFile(join(fixtureDir, `${name}.html`), 'utf8')]),
));

const profile = await mkdtemp(join(tmpdir(), 'saiji-chat-smoke-'));
const launchOptions = {
  headless: !process.env.SAIJI_HEADED,
  args: [
    `--disable-extensions-except=${extensionPath}`,
    `--load-extension=${extensionPath}`,
    '--disable-blink-features=AutomationControlled',
  ],
  viewport: { width: 1280, height: 900 },
  locale: 'en-US',
  timezoneId: 'Asia/Tokyo',
};
if (process.env.SAIJI_CHROME) launchOptions.executablePath = process.env.SAIJI_CHROME;
else launchOptions.channel = 'chromium';

const context = await chromium.launchPersistentContext(profile, launchOptions);
const externalRequests = [];
const checks = [];
const check = (name, ok, detail) => {
  checks.push({ name, ok: Boolean(ok), detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail === undefined ? '' : ' ' + JSON.stringify(detail)}`);
};

const fulfill = (route, name) => route.fulfill({
  contentType: 'text/html; charset=utf-8',
  body: fixtures[name],
});

await context.route('**/*', route => {
  const request = route.request();
  const url = new URL(request.url());
  // The options page and its packaged scripts are local to the extension.
  if (url.protocol === 'chrome-extension:' && worker && url.host === new URL(worker.url()).host) return route.continue();
  const isDocument = request.resourceType() === 'document';
  if (url.hostname === 'youtube.com' || url.hostname === 'www.youtube.com') {
    if (!isDocument) return route.abort();
    if (url.pathname === '/live_chat') return fulfill(route, 'youtube-live-chat');
    if (url.pathname === '/watch') return fulfill(route, url.searchParams.get('v') === 'live' ? 'youtube-live' : 'youtube-normal');
    if (url.pathname === '/') return fulfill(route, 'youtube-normal');
    return route.abort();
  }
  if (url.hostname === 'twitch.tv' || url.hostname === 'www.twitch.tv') {
    return isDocument ? fulfill(route, 'twitch-chat') : route.abort();
  }
  externalRequests.push(request.url());
  return route.abort();
});

let worker;
try {
  [worker] = context.serviceWorkers();
  if (!worker) worker = await context.waitForEvent('serviceworker', { timeout: 15000 });
} catch {
  console.error('[saiji] the extension did not start. Set SAIJI_CHROME to a full Chrome/Chromium binary.');
  await context.close();
  await rm(profile, { recursive: true, force: true });
  process.exit(1);
}

// The install handler writes defaults asynchronously; wait it out and verify
// every write so the smoke test does not race extension initialization.
await sleep(2000);
const swEval = async (fn, arg) => {
  for (let attempt = 0; attempt < 6; attempt++) {
    const current = context.serviceWorkers()[0];
    if (current) {
      try { return await current.evaluate(fn, arg); } catch { /* worker restarted */ }
    }
    await sleep(300);
  }
  throw new Error('extension service worker is unavailable');
};
const setStorage = async value => {
  for (let attempt = 0; attempt < 12; attempt++) {
    await swEval(async value => { await chrome.storage.local.set(value); }, value);
    const current = await swEval(async keys => chrome.storage.local.get(keys), Object.keys(value));
    const ok = Object.entries(value).every(([key, expected]) =>
        isDeepStrictEqual(current[key], expected));
    if (ok) return;
    await sleep(250);
  }
  throw new Error(`storage did not settle: ${JSON.stringify(value)}`);
};
const sendToTab = async (urlPart, message) => {
  for (let attempt = 0; attempt < 10; attempt++) {
    const sent = await swEval(async ({ urlPart, message }) => {
      const tabs = await chrome.tabs.query({});
      const tab = tabs.find(tab => (tab.url || '').includes(urlPart));
      if (!tab) return false;
      try { await chrome.tabs.sendMessage(tab.id, message); return true; } catch { return false; }
    }, { urlPart, message });
    if (sent) return;
    await sleep(200);
  }
  throw new Error(`content script did not accept ${message.type}`);
};

const resetStorage = async () => {
  await setStorage({ filterEnabled: true, ngWords: [], bannedIds: [], commentLockEnabled: false });
  await sleep(600);
};

const isVisible = async (page, selector, framePart) => {
  const target = framePart ? page.frames().find(frame => frame.url().includes(framePart)) : page;
  if (!target) return null;
  return target.evaluate(selector => {
    const element = document.querySelector(selector);
    return element ? element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : null;
  }, selector);
};

const withPage = async (url, waitMs, run) => {
  const page = await context.newPage();
  const logs = [];
  page.on('console', message => { if (message.text().includes('Saiji')) logs.push(message.text()); });
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
  await sleep(waitMs);
  try { await run(page, logs); } finally { await page.close(); }
};

const addTwitchMessage = (page, { probe, user, text, wrap = false }) => page.evaluate(({ probe, user, text, wrap }) => {
  const holder = document.createElement('div');
  holder.innerHTML = `<div class="chat-line__message" data-a-target="chat-line-message" data-a-user="${user}" data-probe="${probe}">
    <span class="chat-line__message--username"><span data-a-user="${user}">${user}</span></span>
    <span class="text-fragment">${text}</span>
  </div>`;
  const message = holder.firstElementChild;
  if (wrap) {
    const wrapper = document.createElement('div');
    wrapper.className = 'wrapper';
    wrapper.dataset.probe = probe;
    wrapper.style.border = '1px solid transparent';
    wrapper.appendChild(message);
    document.querySelector('.chat-scrollable-area__message-container').appendChild(wrapper);
  } else {
    document.querySelector('.chat-scrollable-area__message-container').appendChild(message);
  }
}, { probe, user, text, wrap });

async function runSmoke() {
  // Storage changes in another tab must not require a settings reload (#50).
  await resetStorage();
  await withPage(new URL('/options.html', worker.url()).href, 0, async page => {
    const draft = page.locator('input').first();
    await draft.fill('unfinished');
    await setStorage({ bannedIds: ['twitch\u001factor'] });
    const tabs = page.locator('button');
    await tabs.nth(1).filter({ hasText: '1' }).waitFor({ timeout: 3000 });
    check('settings: list sync preserves draft', await draft.inputValue() === 'unfinished');
    await tabs.nth(1).click();
    const actor = page.locator('li').filter({ hasText: 'twitch: actor' });
    check('settings: external ban appears', await actor.isVisible());
    await setStorage({ bannedIds: [] });
    await actor.waitFor({ state: 'detached', timeout: 3000 });
    check('settings: external removal appears', await page.locator('li').count() === 0);

    await tabs.nth(2).click();
    await page.locator('[name=orders]').check();
    await page.reload();
    await page.locator('button').nth(2).click();
    await page.locator('[name=orders]:checked').waitFor({ timeout: 3000 });
    check('settings: optional filter persists', await page.locator('[name=insults]').isChecked());
    await page.locator('[name=orders]').uncheck();
  });

  // 1. YouTube normal comments: NG on a top-level comment and on a reply.
  await resetStorage();
  await setStorage({ ngWords: [{ word: 'ALPHAWORD', platform: 'both' }] });
  await withPage('https://www.youtube.com/watch?v=normal', 900, async page => {
    check('youtube normal: matching comment hidden', await isVisible(page, '[data-probe="c1"]') === false);
    check('youtube normal: unrelated comment stays visible', await isVisible(page, '[data-probe="c2"]') === true);
  });

  await resetStorage();
  await setStorage({ ngWords: [{ word: 'BETAWORD', platform: 'both' }] });
  await withPage('https://www.youtube.com/watch?v=normal', 900, async page => {
    check('youtube reply: parent stays visible', await isVisible(page, '[data-probe="c1"]') === true);
    check('youtube reply: matching reply hidden', await isVisible(page, '[data-probe="r1"]') === false);
  });

  // Author and thread boundaries (#65–68, #70–71).
  await resetStorage();
  await setStorage({ ngWords: [{ word: 'BAD', platform: 'both' }] });
  await withPage('https://www.twitch.tv/fixture', 500, async page => {
    await page.evaluate(() => {
      for (let i = 0; i < 3; i++) document.querySelector('#messages').insertAdjacentHTML('beforeend',
        '<div class="chat-line__message" data-a-user="alice"><span class="mention-fragment" data-a-user="bob">@bob</span><span class="text-fragment">BAD' + i + '</span></div>');
    });
    // Wait for ID-less live rows and the worker's serialized storage writes.
    let ids = [];
    for (let i=0;i<30 && !ids.length;i++) {
      await sleep(50);
      ids = await swEval(async () => (await chrome.storage.local.get('bannedIds')).bannedIds);
    }
    check('mention: only the writer is banned', isDeepStrictEqual(ids, ['twitch\u001falice']), ids);
  });
  await setStorage({ bannedIds: [], ngWords: [{ word: 'ALPHAWORD', platform: 'both' }] });
  await withPage('https://www.youtube.com/watch?v=normal', 800, async page => {
    await page.evaluate(() => {
      const sample = () => {
        if (document.querySelector('[data-probe=c1]').checkVisibility()) window.exposed = true;
        window.sampleFrame = requestAnimationFrame(sample);
      };
      sample();
    });
    await setStorage({ ngWords: ['ALPHAWORD', 'unrelated'].map(word => ({ word, platform: 'both' })) });
    await sleep(700);
    check('rescan: hidden parent never painted', await page.evaluate(() => {
      cancelAnimationFrame(window.sampleFrame);
      return !window.exposed;
    }));
    await page.evaluate(() => document.querySelector('[data-probe=c2] ytd-comment-view-model')
      .append(document.createElement('ytd-menu-renderer')));
    const menu = page.locator('[data-probe=c2] ytd-menu-renderer');
    await menu.evaluate(node => node.replaceWith(node.cloneNode(true)));
    check('menu: clone has one button', await menu.locator('button').count() === 1);
    await menu.evaluate(node => node.replaceChildren(document.createElement('span')));
    await menu.locator('.saiji-mute-user').click({ timeout: 3000 });
    await sleep(400);
    await page.evaluate(() => { document.querySelector('[data-probe=c2] #author-text').href = '/@carol/?feature=shared#tab'; });
    await sleep(300);
    check('menu: mute survives author URL suffix', await isVisible(page, '[data-probe=c2]') === false);
    for (const suffix of ['A', 'B', 'C']) {
      await page.evaluate(suffix => {
        document.querySelector('#contents').innerHTML = comment('mix', 'alice', 'ALPHAWORD',
          '<a href="/watch?v=normal&lc=reply-' + suffix + '"></a>' +
          '<ytd-comment-renderer><a id="author-text" href="/@bob">bob</a><span id="content-text">hi</span></ytd-comment-renderer>');
      }, suffix);
      await sleep(300);
      check('mixed renderers: parent filtered ' + suffix, await isVisible(page, '[data-probe=mix]') === false);
    }
    const ids = await swEval(async () => (await chrome.storage.local.get('bannedIds')).bannedIds);
    check('reply links do not ban parent', isDeepStrictEqual(ids, ['youtube\u001f@carol']), ids);
    await page.evaluate(() => {
      document.querySelector('#contents').innerHTML = comment('deleted', 'alice', 'hello',
        reply('bad', 'bob', 'ALPHAWORD') + reply('ok', 'dave', 'hello'));
      document.querySelector('#comment-container').remove();
    });
    await sleep(350);
    check('missing parent: only matching reply hidden', await isVisible(page, '[data-probe=bad]') === false &&
      await isVisible(page, '[data-probe=ok]') === true);
  });

  // 2. Platform-specific NG words.
  await resetStorage();
  await setStorage({ ngWords: [{ word: 'ALPHAWORD', platform: 'youtube_live' }] });
  await withPage('https://www.youtube.com/watch?v=normal', 900, async page => {
    check('platform: youtube_live word does not hide a normal comment', await isVisible(page, '[data-probe="c1"]') === true);
    await setStorage({ ngWords: [{ word: 'ALPHAWORD', platform: 'youtube_normal' }] });
    await sleep(1200);
    check('platform: youtube_normal word hides a normal comment', await isVisible(page, '[data-probe="c1"]') === false);
  });

  // 3. Filter OFF restores rule-hidden comments, ON hides again.
  await resetStorage();
  await setStorage({ ngWords: [{ word: 'ALPHAWORD', platform: 'both' }] });
  await withPage('https://www.youtube.com/watch?v=normal', 900, async page => {
    check('toggle: hidden before OFF', await isVisible(page, '[data-probe="c1"]') === false);
    await sendToTab('youtube.com/watch', { type: 'TOGGLE_FILTER', enabled: false });
    await sleep(700);
    check('toggle: restored after OFF', await isVisible(page, '[data-probe="c1"]') === true);
    await sendToTab('youtube.com/watch', { type: 'TOGGLE_FILTER', enabled: true });
    await sleep(1400);
    check('toggle: hidden after ON', await isVisible(page, '[data-probe="c1"]') === false);
  });

  // 4. A comment appended after the initial mount.
  await resetStorage();
  await setStorage({ ngWords: [{ word: 'GAMMAWORD', platform: 'both' }] });
  await withPage('https://www.youtube.com/watch?v=normal', 3600, async page => {
    check('late comment: appended comment hidden', await isVisible(page, '[data-probe="c3"]') === false);
  });

  // 5. SPA navigation via pushState.
  await resetStorage();
  await setStorage({ ngWords: [{ word: 'DELTAWORD', platform: 'both' }] });
  await withPage('https://www.youtube.com/watch?v=spa', 900, async page => {
    await page.click('#next-video');
    await sleep(1500);
    check('spa: url changed', page.url().includes('spa-next'));
    check('spa: new comment hidden after remount', await isVisible(page, '[data-probe="s1"]') === false);
  });

  // YouTube popout chat has no parent watch page (#55).
  await resetStorage();
  await setStorage({ commentLockEnabled: true, ngWords: [{ word: 'LIVEWORD', platform: 'youtube_live' }] });
  await withPage('https://www.youtube.com/live_chat?v=live', 800, async page => {
    check('popout: NG hidden', await isVisible(page, '[data-probe=m1]') === false);
    check('popout: safe visible', await isVisible(page, '[data-probe=m2]') === true);
    const blocked = () => page.evaluate(() => !document.querySelector('#input').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })));
    check('popout: button and Enter locked', await page.locator('button').isDisabled() && await blocked());
    await sendToTab('youtube.com/live_chat', { type: 'TOGGLE_COMMENT_LOCK', enabled: false });
    check('popout: button and Enter restored', await page.locator('button').isEnabled() && !await blocked());
  });

  // A replay and the ordinary comment thread share the watch page (#48, #49).
  await resetStorage();
  await setStorage({ ngWords: [
    { word: 'ALPHAWORD', platform: 'youtube_normal' },
    { word: 'BETAWORD', platform: 'youtube_live' },
    { word: 'LIVEWORD', platform: 'youtube_live' },
    { word: 'safe', platform: 'youtube_normal' },
  ] });
  await withPage('https://www.youtube.com/watch?v=normal', 800, async page => {
    await page.evaluate(() => {
      const frame = document.createElement('iframe');
      frame.id = 'chatframe';
      frame.src = '/live_chat?v=live';
      document.body.append(frame);
    });
    await sleep(2100);
    check('replay: normal rule still hides parent', await isVisible(page, '[data-probe=c1]') === false);
    check('replay: chat rule hides message', await isVisible(page, '[data-probe=m1]', '/live_chat') === false);
    check('replay: normal rule excludes chat', await isVisible(page, '[data-probe=m2]', '/live_chat') === true);
    await page.evaluate(() => {
      document.querySelector('[data-probe=c1] #content-text').textContent = 'hello';
      document.querySelectorAll('ytd-comment-view-model, body').forEach(node =>
        node.append(document.createElement('ytd-menu-renderer')));
    });
    await sleep(400);
    check('replay: live rule excludes normal reply', await isVisible(page, '[data-probe=r1]') === true);
    check('mute: one button per comment, none outside', await page.locator('body > ytd-menu-renderer button').count() === 0 &&
      await page.locator('ytd-comment-view-model .saiji-mute-user').count() === await page.locator('ytd-comment-view-model').count());
    await page.locator('[data-probe=r1] .saiji-mute-user').click({ timeout: 3000 });
    await sleep(1100);
    check('mute: only the selected reply disappears', await isVisible(page, '[data-probe=r1]') === false &&
      await isVisible(page, '[data-probe=c1]') === true);
    check('mute: replay filtering survives sync', await isVisible(page, '[data-probe=m1]', '/live_chat') === false);
  });

  // 6. Live chat iframe created after the content script starts.
  await resetStorage();
  await setStorage({ ngWords: [{ word: 'LIVEWORD', platform: 'both' }] });
  await withPage('https://www.youtube.com/watch?v=live', 3600, async page => {
    check('live: chat iframe mounted', Boolean(page.frames().find(frame => frame.url().includes('/live_chat'))));
    check('live: matching chat message hidden on first load', await isVisible(page, '[data-probe="m1"]', '/live_chat') === false);
    check('live: unrelated chat message visible', await isVisible(page, '[data-probe="m2"]', '/live_chat') === true);
  });

  // 7. Replacing the chat iframe must not disable filtering.
  await resetStorage();
  await setStorage({ ngWords: [{ word: 'LIVEWORD', platform: 'both' }] });
  await withPage('https://www.youtube.com/watch?v=live', 3600, async page => {
    await page.evaluate(() => {
      const old = document.querySelector('#chatframe');
      const frame = document.createElement('iframe');
      frame.id = 'chatframe';
      frame.src = 'https://www.youtube.com/live_chat?v=live&replaced=1';
      old.replaceWith(frame);
    });
    await sleep(2200);
    check('live: filtering survives iframe replacement', await isVisible(page, '[data-probe="m1"]', '/live_chat') === false);
  });

  // Lock every composer, including late inputs (#69).
  await resetStorage();
  await withPage('https://www.youtube.com/live_chat?v=test', 600, async page => {
    await page.locator('#input').evaluate(el => el.removeAttribute('contenteditable'));
    await sendToTab('youtube.com/live_chat', { type: 'TOGGLE_COMMENT_LOCK', enabled: true });
    await page.locator('#input').evaluate(el => el.setAttribute('contenteditable', 'true'));
    const send = composing => page.locator('#input').evaluate((el, isComposing) => el.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', isComposing, bubbles: true, cancelable: true })), composing);
    check('late input: Enter blocked, IME allowed', !await send(false) && await send(true));
    await sendToTab('youtube.com/live_chat', { type: 'TOGGLE_COMMENT_LOCK', enabled: false });
    check('late input: unlock restores Enter', await send(false));
  });
  await setStorage({ commentLockEnabled: true });
  await withPage('https://www.twitch.tv/fixture', 600, async page => {
    await page.evaluate(() => {
      const old = document.querySelector('#composer');
      const active = old.cloneNode(true);
      active.id = 'active';
      old.hidden = true;
      old.after(active);
    });
    const states = () => page.locator('[data-a-target=chat-input]').evaluateAll(inputs =>
      inputs.map(input => [input.parentElement.querySelector('button').disabled,
        !input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))]));
    check('both composers locked', isDeepStrictEqual(await states(), [[true, true], [true, true]]));
    await sendToTab('twitch.tv/fixture', { type: 'TOGGLE_COMMENT_LOCK', enabled: false });
    check('both composers unlocked', isDeepStrictEqual(await states(), [[false, false], [false, false]]));
  });

  // 8. Comment lock on the live chat input.
  await resetStorage();
  await setStorage({ commentLockEnabled: true });
  await withPage('https://www.youtube.com/watch?v=live', 3600, async page => {
    const state = await page.frames().find(frame => frame.url().includes('/live_chat'))?.evaluate(() => {
      const button = document.querySelector('#send-button button');
      const input = document.querySelector('#input');
      const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      input?.dispatchEvent(enter);
      return { disabled: button?.hasAttribute('disabled'), prevented: enter.defaultPrevented };
    });
    check('lock: live send button disabled', state?.disabled === true, state);
    check('lock: live Enter blocked', state?.prevented === true);
    await sendToTab('youtube.com/watch', { type: 'TOGGLE_COMMENT_LOCK', enabled: false });
    await sleep(900);
    const unlocked = await page.frames().find(frame => frame.url().includes('/live_chat'))?.evaluate(() => {
      const button = document.querySelector('#send-button button');
      const input = document.querySelector('#input');
      const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      input?.dispatchEvent(enter);
      return { disabled: button?.hasAttribute('disabled'), prevented: enter.defaultPrevented };
    });
    check('lock: live send button restored', unlocked?.disabled === false, unlocked);
    check('lock: live Enter restored', unlocked?.prevented === false);
  });

  // Mixed batches, cloned nodes and site redraws (#51–53, #57–58).
  await resetStorage();
  await setStorage({
    ngWords: [{ word: 'EPSILONWORD', platform: 'twitch' }],
    bannedIds: ['twitch\u001frootonly'],
    commentLockEnabled: true,
  });
  await withPage('https://www.twitch.tv/fixture', 700, async page => {
    await page.evaluate(() => {
      const list = document.querySelector('#messages');
      const original = list.querySelector('[data-probe=t1]');
      const clone = original.cloneNode(true);
      clone.dataset.probe = 'clone';
      clone.querySelector('.text-fragment').textContent = 'hello';
      list.append(clone);
      original.style.removeProperty('display');
      const row = (id, user, text) =>
        `<div id="${id}" class="chat-line__message" data-a-user="${user}"><span class="text-fragment">${text}</span></div>`;
      list.insertAdjacentHTML('beforeend',
        row('rootonly', 'rootonly', 'hello') +
        '<div>' + row('a', 'a', 'hello') + row('b', 'b', 'EPSILONWORD') + '</div>' +
        '<div>' + row('c', 'c', 'EPSILONWORD') + row('d', 'd', 'hello') + '</div>' +
        '<div id="site-hidden" class="chat-line__message" style="display:none!important">hidden</div>');
      const button = document.querySelector('[data-a-target=chat-send-button]');
      button.replaceWith(button.cloneNode(true));
    });
    await sleep(400);
    check('twitch: row-only author muted', await isVisible(page, '#rootonly') === false);
    check('twitch: mixed batch filtered independently',
      await isVisible(page, '#a') && await isVisible(page, '#b') === false &&
      await isVisible(page, '#c') === false && await isVisible(page, '#d'));
    check('twitch: redraw retains hide', await isVisible(page, '[data-probe=t1]') === false);
    check('twitch: safe clone visible', await isVisible(page, '[data-probe=clone]'));
    await sendToTab('twitch.tv/fixture', { type: 'TOGGLE_COMMENT_LOCK', enabled: false });
    check('twitch: cloned lock released', await page.locator('[data-a-target=chat-send-button]').isEnabled());
    await sendToTab('twitch.tv/fixture', { type: 'TOGGLE_FILTER', enabled: false });
    check('twitch: OFF preserves only site hiding', await isVisible(page, '[data-probe=t1]') &&
      await isVisible(page, '[data-probe=clone]') && await isVisible(page, '#site-hidden') === false);
  });

  // Reused chat slots and delayed identity (#72–74, #78).
  const stats = () => swEval(() => chrome.storage.local.get(['sessionFiltered', 'bannedIds']));
  const resetCounts = async () => {
    await resetStorage();
    await setStorage({ sessionFiltered: 0, ngWords: [{ word: 'BAD', platform: 'both' }] });
  };
  await resetCounts();
  await withPage('https://www.twitch.tv/fixture', 500, async page => {
    await page.evaluate(() => document.querySelector('#messages').insertAdjacentHTML('beforeend',
      '<div id="late" data-a-user="actor"><span>BAD</span></div>'));
    await page.evaluate(() => { document.querySelector('#late').className = 'chat-line__message'; });
    await page.evaluate(() => { document.querySelector('#late span').className = 'text-fragment'; });
    await sleep(200);
    check('late classes: NG hidden', await isVisible(page, '#late') === false);
    for (const text of ['hi', 'BAD', 'hi', 'BAD']) {
      await page.evaluate(text => { document.querySelector('#late span').textContent = text; }, text);
      await sleep(150);
    }
    let result = await stats();
    for (let i=0;i<30 && !result.bannedIds.length;i++) {
      await sleep(50);
      result = await stats();
    }
    check('live reuse: three strikes despite identical NG text', result.sessionFiltered === 3 &&
      result.bannedIds.includes('twitch\u001factor'), result);
  });
  await resetCounts();
  await withPage('https://www.twitch.tv/videos/123', 750, async page => {
    await page.evaluate(() => {
      document.querySelector('#messages').innerHTML = message('slot', 'actor', 'BAD');
      document.querySelector('[data-probe=slot]').dataset.timestampMs = '1000';
      document.querySelector('[data-probe=slot]').dataset.messageId = 'a';
    });
    await sleep(300);
    for (const id of ['b', 'a', 'c']) {
      await page.evaluate(id => { document.querySelector('[data-probe=slot]').dataset.messageId = id; }, id);
      await sleep(350);
    }
    const result = await stats();
    check('VOD: ID-only changes count a, b, c exactly once', result.sessionFiltered === 3 &&
      result.bannedIds.includes('twitch\u001factor'), result);
  });
  await resetCounts();
  await withPage('https://www.twitch.tv/videos/456', 750, async page => {
    await addTwitchMessage(page, { probe: 'late', user: 'actor', text: 'BAD' });
    await sleep(300);
    await page.evaluate(() => { document.querySelector('[data-probe=late]').id = 'stable'; });
    await sendToTab('twitch.tv/videos/', { type: 'REMOUNT_OBSERVER' });
    await sleep(800);
    check('VOD: late ID does not recount', (await stats()).sessionFiltered === 1);
  });

  // 9. Twitch: NG, reply wrapper, ban, platform filter, lock, SPA, DOM reuse.
  await resetStorage();
  await setStorage({ ngWords: [{ word: 'EPSILONWORD', platform: 'both' }] });
  await withPage('https://www.twitch.tv/fixture', 900, async page => {
    check('twitch: matching message hidden', await isVisible(page, '[data-probe="t1"]') === false);
    check('twitch: unrelated message visible', await isVisible(page, '[data-probe="t2"]') === true);
  });

  await resetStorage();
  await setStorage({ ngWords: [{ word: 'ZETAWORD', platform: 'both' }] });
  await withPage('https://www.twitch.tv/fixture', 900, async page => {
    await addTwitchMessage(page, { probe: 'w1', user: 'probeuser', text: 'Wrapped ZETAWORD message', wrap: true });
    await sleep(1200);
    check('twitch: wrapped message hidden', await isVisible(page, '[data-probe="w1"]') === false);
  });

  await resetStorage();
  await setStorage({ bannedIds: ['twitch\u001fprobeuser'] });
  await withPage('https://www.twitch.tv/fixture', 900, async page => {
    await addTwitchMessage(page, { probe: 'b1', user: 'probeuser', text: 'Safe but banned author' });
    await sleep(1200);
    check('twitch: scoped banned author hidden', await isVisible(page, '[data-probe="b1"]') === false);
  });

  await resetStorage();
  await setStorage({ ngWords: [{ word: 'EPSILONWORD', platform: 'youtube_live' }] });
  await withPage('https://www.twitch.tv/fixture', 900, async page => {
    check('twitch: youtube_live word does not hide Twitch', await isVisible(page, '[data-probe="t1"]') === true);
  });

  await resetStorage();
  await setStorage({ commentLockEnabled: true });
  await withPage('https://www.twitch.tv/fixture', 900, async page => {
    const state = await page.evaluate(() => {
      const button = document.querySelector('[data-a-target="chat-send-button"]');
      const input = document.querySelector('[data-a-target="chat-input"]');
      const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      const ime = new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true });
      input?.dispatchEvent(enter);
      input?.dispatchEvent(ime);
      return { disabled: button?.hasAttribute('disabled'), prevented: enter.defaultPrevented, imePrevented: ime.defaultPrevented };
    });
    check('twitch lock: send button disabled', state.disabled === true, state);
    check('twitch lock: Enter blocked', state.prevented === true);
    check('twitch lock: IME Enter allowed', state.imePrevented === false);
    await sendToTab('twitch.tv/fixture', { type: 'TOGGLE_COMMENT_LOCK', enabled: false });
    await sleep(900);
    const unlocked = await page.evaluate(() => {
      const button = document.querySelector('[data-a-target="chat-send-button"]');
      const input = document.querySelector('[data-a-target="chat-input"]');
      const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      input?.dispatchEvent(enter);
      return { disabled: button?.hasAttribute('disabled'), prevented: enter.defaultPrevented };
    });
    check('twitch lock: send button restored', unlocked.disabled === false, unlocked);
    check('twitch lock: Enter restored', unlocked.prevented === false);
  });

  await resetStorage();
  await setStorage({ ngWords: [{ word: 'SPAWORD', platform: 'both' }] });
  await withPage('https://www.twitch.tv/fixture', 900, async page => {
    await page.click('#next-channel');
    await sleep(1500);
    check('twitch spa: url changed', page.url().includes('otherchannel'));
    check('twitch spa: new message hidden after remount', await isVisible(page, '[data-probe="t3"]') === false);
  });

  await resetStorage();
  await setStorage({ ngWords: [{ word: 'EPSILONWORD', platform: 'both' }] });
  await withPage('https://www.twitch.tv/fixture', 900, async page => {
    check('twitch reuse: hidden before text change', await isVisible(page, '[data-probe="t1"]') === false);
    await page.evaluate(() => { document.querySelector('[data-probe="t1"] .text-fragment').textContent = 'safe text'; });
    await sleep(900);
    check('twitch reuse: restored after safe text', await isVisible(page, '[data-probe="t1"]') === true);
    await page.evaluate(() => { document.querySelector('[data-probe="t1"] .text-fragment').textContent = 'EPSILONWORD again'; });
    await sleep(900);
    check('twitch reuse: hidden after matching text', await isVisible(page, '[data-probe="t1"]') === false);
  });

  await resetStorage();
  await setStorage({ ngWords: [{ word: 'REPLACEDWORD', platform: 'both' }] });
  await withPage('https://www.youtube.com/watch?v=normal', 900, async page => {
    await page.evaluate(() => {
      const old = document.querySelector('#comments #sections #contents');
      const next = document.createElement('div');
      next.id = 'contents';
      next.innerHTML = '<ytd-comment-thread-renderer data-probe="c4"><div id="comment-container"><ytd-comment-view-model id="comment"><div id="body"><div id="main"><div id="header"><div id="header-author"><a id="author-text" href="/@zoe">@zoe</a></div></div><div id="content-text">Replaced container REPLACEDWORD marker</div></div></div></ytd-comment-view-model></div></ytd-comment-thread-renderer>';
      old.replaceWith(next);
    });
    await sleep(1800);
    check('youtube: filtering survives comments container replacement', await isVisible(page, '[data-probe="c4"]') === false);
  });

  await resetStorage();
  await setStorage({ ngWords: [{ word: 'ITEMSREPLACEDWORD', platform: 'both' }] });
  await withPage('https://www.youtube.com/watch?v=live', 3600, async page => {
    const frame = page.frames().find(frame => frame.url().includes('/live_chat'));
    await frame.evaluate(() => {
      const old = document.querySelector('#items');
      const next = document.createElement('div');
      next.id = 'items';
      next.innerHTML = '<yt-live-chat-text-message-renderer data-probe="m3"><div id="author-name">zoe</div><div id="message">Items replaced ITEMSREPLACEDWORD marker</div></yt-live-chat-text-message-renderer>';
      old.replaceWith(next);
    });
    await sleep(1800);
    check('live: filtering survives #items replacement', await isVisible(page, '[data-probe="m3"]', '/live_chat') === false);
  });

  await resetStorage();
  await setStorage({ ngWords: [{ word: 'CONTAINERWORD', platform: 'both' }] });
  await withPage('https://www.twitch.tv/fixture', 900, async page => {
    await page.evaluate(() => {
      const old = document.querySelector('.chat-scrollable-area__message-container');
      const next = document.createElement('div');
      next.className = 'chat-scrollable-area__message-container';
      next.innerHTML = '<div class="chat-line__message" data-a-target="chat-line-message" data-a-user="zoe" data-probe="t4"><span class="text-fragment">Container CONTAINERWORD marker</span></div>';
      old.replaceWith(next);
    });
    await sleep(1800);
    check('twitch: filtering survives message container replacement', await isVisible(page, '[data-probe="t4"]') === false);
  });

  await resetStorage();
  await setStorage({ ngWords: [{ word: 'ALPHAWORD', platform: 'both' }] });
  await withPage('https://www.youtube.com/watch?v=normal', 900, async page => {
    check('restore: hidden before removing the NG word', await isVisible(page, '[data-probe="c1"]') === false);
    await setStorage({ ngWords: [] });
    await sleep(1300);
    check('restore: visible after removing the NG word', await isVisible(page, '[data-probe="c1"]') === true);
  });

  await resetStorage();
  await setStorage({ bannedIds: ['youtube\u001f@alice'] });
  await withPage('https://www.youtube.com/watch?v=normal', 900, async page => {
    check('restore: author hidden by scoped ban', await isVisible(page, '[data-probe="c1"]') === false);
    await setStorage({ bannedIds: [] });
    await sleep(1300);
    check('restore: visible after removing the ban', await isVisible(page, '[data-probe="c1"]') === true);
  });

  await resetStorage();
  await setStorage({ filterEnabled: false, ngWords: [{ word: 'ALPHAWORD', platform: 'both' }] });
  await withPage('https://www.youtube.com/watch?v=normal', 900, async page => {
    check('startup OFF: comments stay visible', await isVisible(page, '[data-probe="c1"]') === true);
    await sendToTab('youtube.com/watch', { type: 'TOGGLE_FILTER', enabled: true });
    await sleep(1400);
    check('startup OFF: enabling the filter hides existing comments', await isVisible(page, '[data-probe="c1"]') === false);
  });

  await resetStorage();
  await withPage('https://www.twitch.tv/fixture', 900, async page => {
    await page.evaluate(() => document.querySelector('[data-a-target="chat-send-button"]')?.setAttribute('disabled', ''));
    await sendToTab('twitch.tv/fixture', { type: 'TOGGLE_COMMENT_LOCK', enabled: true });
    await sleep(900);
    check('twitch lock: site-disabled button stays disabled while locked', await page.evaluate(() => document.querySelector('[data-a-target="chat-send-button"]')?.hasAttribute('disabled')) === true);
    await sendToTab('twitch.tv/fixture', { type: 'TOGGLE_COMMENT_LOCK', enabled: false });
    await sleep(900);
    check('twitch lock: site-disabled button is not enabled on unlock', await page.evaluate(() => document.querySelector('[data-a-target="chat-send-button"]')?.hasAttribute('disabled')) === true);
  });

  await resetStorage();
  await setStorage({ ngWords: [{ word: 'LIVEWORD', platform: 'both' }] });
  await withPage('https://www.youtube.com/watch?v=live', 3600, async page => {
    await page.evaluate(() => document.querySelector('#chatframe')?.remove());
    await sleep(1200);
    await page.evaluate(() => {
      const frame = document.createElement('iframe');
      frame.id = 'chatframe';
      frame.src = 'https://www.youtube.com/live_chat?v=live&readded=1';
      document.querySelector('#chat-slot').appendChild(frame);
    });
    await sleep(2400);
    check('live: filtering resumes after iframe removal and re-add', await isVisible(page, '[data-probe="m1"]', '/live_chat') === false);
  });

  await resetStorage();
  await setStorage({ commentLockEnabled: true });
  await withPage('https://www.youtube.com/watch?v=live', 3600, async page => {
    await page.evaluate(() => {
      const old = document.querySelector('#chatframe');
      const frame = document.createElement('iframe');
      frame.id = 'chatframe';
      frame.src = 'https://www.youtube.com/live_chat?v=live&locked=1';
      old.replaceWith(frame);
    });
    await sleep(2400);
    const state = await page.frames().find(frame => frame.url().includes('/live_chat'))?.evaluate(() => {
      const button = document.querySelector('#send-button button');
      const input = document.querySelector('#input');
      const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      input?.dispatchEvent(enter);
      return { disabled: button?.hasAttribute('disabled'), prevented: enter.defaultPrevented };
    });
    check('lock: re-applied after live iframe replacement', state?.disabled === true && state?.prevented === true, state);
  });

  await resetStorage();
  await setStorage({ commentLockEnabled: true });
  await withPage('https://www.twitch.tv/fixture', 900, async page => {
    await page.evaluate(() => {
      const input = document.querySelector('[data-a-target="chat-input"]');
      const button = document.querySelector('[data-a-target="chat-send-button"]');
      input?.replaceWith(input.cloneNode(true));
      const nextButton = button?.cloneNode(true);
      nextButton?.removeAttribute('disabled');
      button?.replaceWith(nextButton);
    });
    await sleep(1400);
    const state = await page.evaluate(() => {
      const button = document.querySelector('[data-a-target="chat-send-button"]');
      const input = document.querySelector('[data-a-target="chat-input"]');
      const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
      input?.dispatchEvent(enter);
      return { disabled: button?.hasAttribute('disabled'), prevented: enter.defaultPrevented };
    });
    check('twitch lock: re-applied after input/button replacement', state.disabled === true && state.prevented === true, state);
  });
}

async function runRowReadiness() {
  await resetStorage();
  await setStorage({ngWords:[{word:'BAD',platform:'both'}], bannedIds:['youtube\u001fblocked']});
  await withPage('https://www.youtube.com/live_chat?v=order', 300, async page => {
    await page.evaluate(() => {
      document.querySelector('#footer').insertAdjacentHTML('beforeend','<div id="items"><button id="extra">menu</button></div>');
      document.querySelector('#items').insertAdjacentHTML('beforeend',
        '<yt-live-chat-text-message-renderer id="partial"><span id="message">private</span></yt-live-chat-text-message-renderer>');
    });
    await sleep(250);
    check('unrelated menu visible while author pending', await isVisible(page,'#extra') && !await isVisible(page,'#partial'));
    await page.locator('#partial').evaluate(el=>el.insertAdjacentHTML('afterbegin','<b id="author-name">blocked</b>'));
    check('late muted author remains hidden', !await isVisible(page,'#partial'));
    await page.locator('[data-probe=m2]').evaluate(el=>el.dataset.authorId='UC123');
    check('channel metadata completes the same row',await isVisible(page,'[data-probe=m2]'));
  });
  await resetStorage();
  await setStorage({ngWords:[{word:'BAD',platform:'both'}]});
  await withPage('https://www.twitch.tv/fixture',300,async page=>{
    await page.evaluate(()=>{
      const list=document.querySelector('#messages');
      for(let i=0;i<3;i++) list.insertAdjacentHTML('beforeend',
        '<div class="chat-line__message" data-message-id="id'+i+'"><span class="chat-line__message--body"><b data-a-user="target">@target</b> BAD</span></div>');
      list.insertAdjacentHTML('beforeend',
        '<div id="wrapped"><div class="chat-line__message" data-a-user="x"><span class="text-fragment">OK</span></div></div>'+
        '<div class="chat-line__message" id="link"><span class="text-fragment">see </span><a class="link-fragment">https://example.org/BAD</a></div>'+
        '<div class="chat-line__message" id="sales"><span class="text-fragment">フォロワー販売中 </span><a class="link-fragment">https://example.org</a></div>');
    });
    await page.locator('#wrapped>div').evaluate(el=>{el.dataset.aUser='y';el.querySelector('span').textContent='OK';});
    await sleep(300);
    check('mention in alternate body never charged',await swEval(async()=>!(await chrome.storage.local.get('bannedIds')).bannedIds.length));
    check('links participate in both rules',!await isVisible(page,'#sales') && !await isVisible(page,'#link'));
    check('same greeting on a wrapped line',await isVisible(page,'#wrapped>div'));
  });
}

async function runPaidIdentity() {
  await resetStorage();
  await setStorage({bannedIds:['youtube\u001fchannel:UC321'],superChat:'normal'});
  await withPage('https://www.youtube.com/live_chat?v=paid-id',300,async page=>{
    await page.evaluate(()=>{
      const list=document.querySelector('#items');
      list.insertAdjacentHTML('beforeend','<yt-live-chat-paid-message-renderer id="pay" data-message-id="p1"><b id="author-name">fan</b><span id="purchase-amount">500</span></yt-live-chat-paid-message-renderer>');
      list.insertAdjacentHTML('afterend',
        '<yt-live-chat-ticker-paid-message-item-renderer id="tick" data-message-id="p1"><b id="author-name">fan</b>500</yt-live-chat-ticker-paid-message-item-renderer>'+
        '<yt-live-chat-paid-message-renderer id="fixed"><b id="author-name">fan</b><span id="message">hello</span></yt-live-chat-paid-message-renderer>');
    });
    check('amount without message is readable',await isVisible(page,'#pay') && await isVisible(page,'#tick'));
    await page.locator('#fixed').evaluate(el=>el.dataset.authorId='UC321');
    check('fixed copy checks late author',!await isVisible(page,'#fixed'));
    await page.locator('#pay').evaluate(el=>el.insertAdjacentHTML('beforeend','<span id="message">引退しろ</span>'));
    check('late paid text checked',!await isVisible(page,'#pay') && !await isVisible(page,'#tick'));
    await page.locator('#pay').evaluate(el=>el.remove());
    check('ticker still hidden after original exits',!await isVisible(page,'#tick'));
    await page.locator('#tick').evaluate(el=>el.dataset.messageId='p2');
    check('new ticker ID gets a new decision',await isVisible(page,'#tick'));
  });
}

async function runStrikeTiming() {
  const stats = () => swEval(()=>chrome.storage.local.get(['sessionFiltered','bannedIds']));
  for (const replay of [false,true]) {
    await resetStorage();
    await setStorage({ngWords:[{word:'BAD',platform:'both'}],sessionFiltered:0});
    await withPage('https://www.twitch.tv/'+(replay?'videos/123':'fixture'),300,async page=>{
      for (let i=0;i<3;i++) {
        await page.evaluate(({replay,i})=>{
          const row=document.createElement('div');
          row.className='chat-line__message';
          row.dataset.aUser='actor';
          row.id='test-'+i;
          if (replay) row.dataset.messageId='unique'+i;
          row.innerHTML='<span class="text-fragment">BAD</span>';
          document.querySelector('#messages').append(row);
        },{replay,i});
        if (!i) check('hidden while waiting for '+(replay?'time':'ID'), !await isVisible(page,'#test-0'));
        await page.locator('#test-'+i).evaluate((el,{replay,i})=>{
          if (replay) el.dataset.timestampMs=String(i*1000);
          else el.dataset.messageId='single-id';
        },{replay,i});
      }
      await sleep(650);
      const result=await stats();
      if (replay) check('late timestamps count distinct replay strikes',result.sessionFiltered===3 &&
        result.bannedIds.includes('twitch\u001factor'),result);
      else check('one late live ID across three rows counts once',result.sessionFiltered===1 &&
        result.bannedIds.length===0,result);
    });
  }
  await resetStorage();
}

async function runIdentity() {
  await resetStorage();
  await setStorage({ngWords:[{word:'BAD',platform:'both'}],sessionFiltered:0,commentLockEnabled:true});
  await withPage('https://www.twitch.tv/fixture',200,async page => {
    await page.evaluate(() => {
      const list = document.querySelector('#messages');
      for (let i=0;i<3;i++) list.insertAdjacentHTML('beforeend',
        '<div class="chat-line__message recycle" data-message-id="original'+i+'" data-a-user="user'+i+'"><span class="text-fragment">BAD</span></div>');
      list.insertAdjacentHTML('beforeend',
        '<div id="nested" class="chat-line__message"><span class="text-fragment"><span class="mention-fragment">B</span>A</span><span class="text-fragment">D</span></div>' +
        '<div id="space" class="chat-line__message"><span class="text-fragment">BA</span> <span class="text-fragment">D</span></div>' +
        '<div id="bodyonly" class="chat-line__message"><div class="chat-line__message--body">BAD</div></div>');
    });
    check('nested, spaced and body-only Twitch messages', !await isVisible(page,'#nested') &&
      await isVisible(page,'#space') && !await isVisible(page,'#bodyonly'));
    await page.evaluate(() => document.querySelectorAll('.recycle').forEach((row,i) => {
      row.dataset.aUser='innocent';
      row.dataset.messageId='next'+i;
    }));
    await sleep(180);
    await page.evaluate(() => document.querySelectorAll('.recycle span').forEach(el => {el.textContent='hello';}));
    await sleep(100);
    check('staged author change never charges old text',await isVisible(page,'.recycle') &&
      await swEval(async () => (await chrome.storage.local.get('bannedIds')).bannedIds.length === 0));
    check('Enter blocked before parent capture',await page.evaluate(() => {
      let sent = false;
      document.querySelector('#composer').addEventListener('keydown',()=>{sent=true;},true);
      document.querySelector('[data-a-target=chat-input]').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
      return !sent;
    }));
  });
  await setStorage({bannedIds:['youtube\u001f@あいう']});
  await withPage('https://www.youtube.com/watch?v=normal',300,async page => {
    await page.evaluate(() => {
      document.querySelector('#contents').innerHTML = '<ytd-comment-view-model id="standalone"><a id="author-text" href="/@%E3%81%82%E3%81%84%E3%81%86">name</a><span id="content-text">hello</span></ytd-comment-view-model>';
    });
    check('standalone Japanese legacy handle muted',!await isVisible(page,'#standalone'));
    await page.locator('#standalone a').evaluate(el => {el.href='/@unmuted';el.nextElementSibling.textContent='other';});
    check('standalone unmuted visible',await isVisible(page,'#standalone'));
  });
}

async function runSpam() {
  await resetStorage();
  const text = 'これは同じ人が続けて送る長いチャットのテストです。最後の一文字が違っても似た文になります。';
  await withPage('https://www.twitch.tv/fixture', 200, async page => {
    for (let i=0; i<3; i++) await addTwitchMessage(page,{probe:'ordinary'+i,user:'one',text});
    check('duplicate suppression defaults off', await isVisible(page,'[data-probe=ordinary2]'));
    await setStorage({preferences:{repeats:true}});
    await sleep(150);
    await addTwitchMessage(page,{probe:'firstLong',user:'late',text});
    await page.locator('[data-probe=firstLong]').evaluate(el=>el.dataset.messageId='first');
    check('first long post survives ID enrichment',await isVisible(page,'[data-probe=firstLong]'));
    for (let i=0; i<5; i++) await addTwitchMessage(page,{probe:'repeat'+i,user:'two',text:text+i});
    await addTwitchMessage(page,{probe:'other',user:'three',text});
    await addTwitchMessage(page,{probe:'safe',user:'two',text:'ありがとう'});
    check('same viewer only, no strike',await isVisible(page,'[data-probe=repeat0]') &&
      !await isVisible(page,'[data-probe=repeat4]') && await isVisible(page,'[data-probe=other]') &&
      await isVisible(page,'[data-probe=safe]'));
    await setStorage({preferences:{repeats:true,orders:true}});
    await sleep(200);
    check('unrelated settings preserve collapsed repeats',await isVisible(page,'[data-probe=repeat0]') &&
      !await isVisible(page,'[data-probe=repeat4]'));
    await setStorage({preferences:{repeats:false}});
    await sleep(200);
    check('disabling repeats restores the list',await isVisible(page,'[data-probe=repeat4]'));
    await page.evaluate(() => {
      const list = document.querySelector('#messages');
      for (let i=0;i<5;i++) list.insertAdjacentHTML('beforeend',
        '<div class="chat-line__message" data-a-user="Nightbot" data-probe="bot'+i+'"><b data-badge="moderator"></b><span class="text-fragment">フォロワー販売中 https://example.org</span></div>');
    });
    await addTwitchMessage(page,{probe:'impostor',user:'Nightbot',text:'フォロワー販売中 https://example.org'});
    await addTwitchMessage(page,{probe:'onlylink',user:'fan',text:'https://example.org'});
    check('role exemption, name alone insufficient, URL alone allowed',
      await isVisible(page,'[data-probe=bot4]') && !await isVisible(page,'[data-probe=impostor]') &&
      await isVisible(page,'[data-probe=onlylink]'));
  });
  await setStorage({preferences:{}});
}

async function runPaid() {
  await resetStorage();
  await setStorage({ superChat: 'normal', sessionFiltered: 0 });
  await withPage('https://www.youtube.com/live_chat?v=paid', 200, async page => {
    await page.evaluate(() => {
      const list = document.querySelector('#items');
      list.insertAdjacentHTML('beforeend', '<yt-live-chat-paid-message-renderer data-message-id="p1" style="display:block;background:red"><b id="author-name">fan</b><span id="purchase-amount">100</span><div id="message">cheers</div></yt-live-chat-paid-message-renderer>');
      list.insertAdjacentHTML('beforebegin','<yt-live-chat-ticker-paid-message-item-renderer data-message-id="p1">100</yt-live-chat-ticker-paid-message-item-renderer>');
    });
    const row = 'yt-live-chat-paid-message-renderer';
    const ticker = 'yt-live-chat-ticker-paid-message-item-renderer';
    const change = async mode => {
      await setStorage({superChat:mode});
      await page.waitForFunction(value => document.documentElement.dataset.saijiPaid === value,mode,{timeout:2500});
    };
    check('paid: normal',await isVisible(page,row) && await isVisible(page,ticker));
    await change('amount');
    check('paid: amount only',!await isVisible(page,row+' #message') && await isVisible(page,row+' #purchase-amount'));
    await change('plain');
    check('paid: no highlight or ticker',await isVisible(page,row+' #message') && !await isVisible(page,ticker) &&
      await page.locator(row).evaluate(el => getComputedStyle(el).backgroundColor === 'rgba(0, 0, 0, 0)'));
    await change('hidden');
    check('paid: hidden without affecting chat',!await isVisible(page,row) && !await isVisible(page,ticker) &&
      await isVisible(page,'[data-probe=m2]'));
    await page.locator(row+' #message').evaluate(el => { el.textContent='引退しろ'; });
    await change('normal');
    await sleep(200);
    check('paid: NG persists across modes and counts once',!await isVisible(page,row) && !await isVisible(page,ticker) &&
      await swEval(async () => (await chrome.storage.local.get('sessionFiltered')).sessionFiltered) === 1);
  });
}

async function runVisibility() {
  await resetStorage();
  await setStorage({ ngWords: [{ word: 'LIVEWORD', platform: 'both' }] });
  const page = await context.newPage();
  try {
    await page.addInitScript(() => {
      window.leaked = false;
      const sample = () => {
        for (const el of document.querySelectorAll('[data-probe=m1], [data-probe=copy]')) {
          if (el.checkVisibility({ checkOpacity:true, checkVisibilityCSS:true })) window.leaked = true;
        }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });
    await page.goto('https://www.youtube.com/live_chat?v=first');
    await page.locator('[data-probe=m2][data-saiji-ready]').waitFor({timeout:5000});
    await page.evaluate(() => {
      const row = document.querySelector('[data-probe=m2]');
      const clone = row.cloneNode(true);
      clone.dataset.probe = 'copy';
      clone.querySelector('#message').textContent = '引退しろとか言うな';
      row.after(clone);
      const broken = row.cloneNode(true);
      broken.dataset.probe = 'broken';
      broken.querySelector('#message').id = 'unknown';
      const later = row.cloneNode(true);
      later.dataset.probe = 'later';
      clone.after(broken, later);
    });
    await sleep(80);
    check('first paint and reused approval protected', !await page.evaluate(() => window.leaked));
    check('incomplete message delays the following row', !await isVisible(page,'[data-probe=later]'));
    await page.locator('.saiji-recovery').waitFor({timeout:3500});
    check('unreadable row isolated without blocking input', !await isVisible(page,'[data-probe=broken]') &&
      await isVisible(page,'#input') && await isVisible(page,'[data-probe=later]'));
    await page.locator('#unknown').evaluate(el => { el.id = 'message'; });
    await page.locator('.saiji-recovery').waitFor({state:'detached',timeout:2500});
    check('automatic recovery', await isVisible(page,'[data-probe=broken]') && !await page.evaluate(() => window.leaked));
    await page.evaluate(() => {
      const batch = document.createDocumentFragment();
      for (let i=0; i<100; i++) {
        const el = document.querySelector('[data-probe=m2]').cloneNode(true);
        el.dataset.probe = 'burst';
        el.querySelector('#author-name').textContent = 'viewer' + i;
        el.querySelector('#message').textContent = i % 2 ? 'LIVEWORD' : String(i);
        batch.append(el);
      }
      document.querySelector('#items').append(batch);
    });
    await sleep(100);
    const seen = await page.locator('[data-probe=burst]').evaluateAll(rows => rows.filter(el =>
      el.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})).map(el => Number(el.querySelector('#message').textContent)));
    check('burst preserves every permitted row in order', isDeepStrictEqual(seen, Array.from({length:50},(_,i)=>i*2)));
  } finally { await page.close(); }
}

const quick = process.argv.includes('--v2');
const flowOnly = process.argv.includes('--flow');
try {
  if (!flowOnly) { await runVisibility(); await runPaid(); await runSpam(); await runIdentity(); await runStrikeTiming(); await runPaidIdentity(); await runRowReadiness(); }
  if (!flowOnly && !quick) await runSmoke();
  if (!quick) await runChatFlow({
    context, setStorage, check,
    readFiltered: () => swEval(async () => (await chrome.storage.local.get('sessionFiltered')).sessionFiltered),
    demo: flowOnly && Boolean(process.env.SAIJI_HEADED),
  });
  check('no requests left the fixture origins', externalRequests.length === 0, externalRequests.slice(0, 5));
} finally {
  await context.close();
  await rm(profile, { recursive: true, force: true });
}

const failed = checks.filter(check => !check.ok);
await mkdir(join(root, 'logs'), { recursive: true });
await writeFile(join(root, 'logs', quick ? 'chat-v2.json' : flowOnly ? 'chat-flow.json' : 'chat-smoke.json'), JSON.stringify({ checks, failed: failed.length }, null, 2));
console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
if (failed.length) {
  console.error(`[saiji] ${failed.length} check(s) failed`);
  process.exit(1);
}
