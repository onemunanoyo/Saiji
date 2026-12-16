// A deterministic timeline shared by the interactive player and the E2E checks.
// Each entry is [second, author, body, expected hidden]. Equal times form a burst.
const timeline = [
  [0, 'sora', 'こんばんは！', false],
  [1, 'aki', 'ネタバレ 注意', true],
  [2, 'ネタバレ', '名前だけなら表示される', false],
  [3, 'muted', 'ミュート対象の投稿', true],
  [4, 'aki', 'ここ好き', false],
  ...Array.from({ length: 30 }, (_, i) => [
    5, 'user' + i, i % 3 === 0 ? 'ネタバレ！' : 'おおお！', i % 3 === 0,
  ]),
  [6, 'sora', 'すごい！', false],
  [7, 'ren', 'ネタバレあり', true],
  [8, 'aki', 'またね！', false],
];

const scenarios = [
  ['youtube', 'live', 'https://www.youtube.com/watch?v=stream'],
  ['youtube', 'archive', 'https://www.youtube.com/watch?v=replay'],
  ['twitch', 'live', 'https://www.twitch.tv/fixture'],
  ['twitch', 'archive', 'https://www.twitch.tv/videos/12345'],
];

// Executed in the fixture document. Never calls extension code.
function installPlayer({ timeline, youtube, archive, demo }) {
  const list = document.querySelector('#items, #messages');
  const slider = document.querySelector('input');
  const play = document.querySelector('button');
  let position = -1;
  let timer;
  function row(index) {
    const [time, author, body] = timeline[index];
    const node = document.createElement(archive && !youtube ? 'li' : youtube ? 'yt-live-chat-text-message-renderer' : 'div');
    node.dataset.index = index;
    node.id = 'chat-' + index;
    if (youtube) {
      node.innerHTML = '<b id="author-name"></b> <span id="message"></span>';
    } else {
      node.className = archive ? 'vod-message' : 'chat-line__message';
      node.innerHTML = '<b></b> <span class="text-fragment"></span>';
      node.querySelector('b').dataset.aUser = author;
    }
    node.prepend('0:0' + time + '  ');
    node.querySelector('b').textContent = author;
    node.querySelector('span').textContent = body;
    return node;
  }
  function advance(time, seek = false) {
    if (seek) {
      list.replaceChildren();
      position = -1;
    }
    const batch = document.createDocumentFragment();
    timeline.forEach(([at], i) => {
      if (at > position && at <= time) batch.append(row(i));
    });
    list.append(batch);
    position = time;
    slider.value = time;
    document.querySelector('output').textContent = time + ' 秒';
    list.scrollTop = list.scrollHeight;
    if (time === Number(slider.max)) pause();
  }
  function pause() {
    clearInterval(timer);
    timer = null;
    play.textContent = '再生';
  }
  play.onclick = () => {
    if (timer) return pause();
    if (position === Number(slider.max)) advance(0, true);
    play.textContent = '一時停止';
    timer = setInterval(() => advance(position + 1), 1000);
  };
  slider.max = timeline.at(-1)[0];
  slider.disabled = !archive;
  slider.oninput = () => advance(Number(slider.value), true);
  window.advance = advance;
  advance(0);
  if (demo) play.click();
}

function markup(youtube, archive) {
  const list = youtube ? '<div id="items"></div>' : archive
    ? '<div class="video-chat__message-list-wrapper"><ul id="messages"></ul></div>'
    : '<div id="messages" class="chat-scrollable-area__message-container"></div>';
  return `<!doctype html><meta charset="utf-8"><style>
    body { margin: 24px auto; max-width: 600px; background: #12141a; color: #eee; font: 16px system-ui }
    #items, #messages { height: 55vh; overflow: auto; padding: 0; margin: 16px 0 }
    [data-index] { display: block; padding: 8px; border-bottom: 1px solid #343943 }
    b { color: #9ddaff } button { padding: 6px 16px } input { width: 55% }
    </style><h2>${youtube ? 'YouTube' : 'Twitch'} · ${archive ? '録画' : 'ライブ'}</h2>
    <p>ローカル再現　NG ワード「ネタバレ」　ミュート「muted」</p>
    <button>再生</button> <input type="range" min="0"> <output></output>${list}`;
}

export async function runChatFlow({ context, setStorage, check, readFiltered, demo }) {
  for (const [platform, mode, url] of scenarios) {
    const youtube = platform === 'youtube';
    const archive = mode === 'archive';
    const label = platform + ' / ' + mode;
    await setStorage({
      filterEnabled: true, commentLockEnabled: false, sessionFiltered: 0,
      ngWords: [{ word: 'ネタバレ', platform: youtube ? 'youtube_live' : 'twitch' }],
      bannedIds: [platform + '\u001fmuted'],
    });
    const page = await context.newPage();
    const path = archive ? '/live_chat_replay' : '/live_chat';
    const html = markup(youtube, archive);
    await page.route(url, route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: youtube ? `<body style="background:#12141a"><ytd-watch-flexy ${archive ? '' : 'is-live'}></ytd-watch-flexy>
        <iframe id="chatframe" style="width:100%;height:95vh;border:0" src="${path}"></iframe>` : html,
    }));
    if (youtube) await page.route('https://www.youtube.com' + path, route =>
      route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }));
    const mounted = page.waitForEvent('console', {
      predicate: msg => msg.text().includes('Observer マウント完了 (' + label + ')'),
      timeout: 5000,
    }).then(() => true, () => false);
    await page.goto(url);
    const frame = youtube ? page.frame({ url: 'https://www.youtube.com' + path }) : page.mainFrame();
    await frame.evaluate(installPlayer, { timeline, youtube, archive, demo });
    check(label + ' mounted', await mounted);
    if (demo) {
      console.log(label + ' — このタブを閉じると次に進みます。');
      await page.waitForEvent('close', { timeout: 0 });
      continue;
    }
    const verify = async (time, step) => {
      const expected = timeline.filter(([at]) => at <= time).map(entry => entry[3]);
      const result = await frame.waitForFunction(expected => {
        const rows = Array.from(document.querySelectorAll('[data-index]'));
        return rows.length === expected.length && rows.every((row, i) =>
          Number(row.dataset.index) === i && row.checkVisibility() !== expected[i]);
      }, expected, { timeout: 3500 }).then(() => true, () => false);
      check(label + ' ' + step, result, result ? undefined : await frame.evaluate(() =>
        Array.from(document.querySelectorAll('[data-index]')).filter(row => row.checkVisibility()).map(row => row.dataset.index)));
    };
    // Exercise the actual play/pause control before stepping through bursts.
    await frame.locator('button').click();
    await frame.locator('[data-index="1"]').waitFor({ state: 'attached', timeout: 5000 });
    await frame.locator('button').click();
    await verify(1, 'play/pause');
    for (const time of [3, 5, 8]) {
      await frame.evaluate(time => window.advance(time), time);
      await verify(time, 't=' + time);
    }
    if (archive) {
      const hidden = timeline.filter(entry => entry[3]).length;
      const verifyCount = async (step, expected) => {
        // COUNT_FILTERED writes are serialized by the background worker.
        let actual = await readFiltered();
        for (let i = 0; actual < expected && i < 50; i++) {
          await page.waitForTimeout(50);
          actual = await readFiltered();
        }
        check(label + ' ' + step, actual === expected, { expected, actual });
      };
      await verifyCount('initial count', hidden);
      for (const time of [1, 8, 4]) {
        await frame.locator('input').fill(String(time));
        await verify(time, 'seek=' + time);
      }
      // A fresh ID with the same author and body must count after the replay.
      // Waiting for this last write also drains prior notifications from seeks.
      await frame.evaluate(() => {
        const row = document.querySelector('[data-index="1"]').cloneNode(true);
        row.id = 'another-post';
        row.removeAttribute('style');
        document.querySelector('#items, #messages').append(row);
      });
      await frame.waitForFunction(() => !document.querySelector('#another-post').checkVisibility(), null, { timeout: 3500 });
      await verifyCount('seeks plus one distinct post', hidden + 1);
    }
    await page.close();
  }
}
