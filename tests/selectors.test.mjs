import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function load(path) {
  const result = await build({ entryPoints: [path], bundle: true, write: false, platform: 'node', format: 'esm' });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}

const selectors = await load('src/shared/selectors.ts');
const filter = await load('src/content/filter.ts');

// Twitch の行は「投稿者名 + 本文」を含むため、本文だけを抽出できるか確認する。
function twitchMessage({ body = 'sample message', username = 'user_name', bodySelector = true } = {}) {
  const bodyEl = { textContent: ` ${body} ` };
  const userEl = {
    textContent: username,
    closest: () => null,
    getAttribute: name => name === 'data-a-user' ? username : null,
  };
  const line = {
    tagName: 'DIV',
    getAttribute: () => null,
    dataset: {},
    textContent: `${username}: ${body}`,
    matches: selector => selector === '.chat-line__message',
    querySelector(selector) {
      if (selector === '[data-a-user]') return userEl;
      if (selector.includes('chat-line-message-body')) return bodySelector ? bodyEl : null;
      return null;
    },
    querySelectorAll(selector) {
      if (selector === '.text-fragment, .mention-fragment, .link-fragment') {
        return bodySelector ? [] : [{ textContent: body }];
      }
      return [];
    },
    style: { getPropertyValue: () => '', getPropertyPriority: () => '', setProperty() {} },
  };
  const wrapper = {
    tagName: 'DIV',
    getAttribute: () => null,
    dataset: {},
    textContent: line.textContent,
    matches: () => false,
    querySelector(selector) {
      if (selector === '.chat-line__message') return line;
      if (selector === '[data-a-user]') return userEl;
      return null;
    },
    querySelectorAll: () => [],
    style: { getPropertyValue: () => '', getPropertyPriority: () => '', setProperty() {} },
  };
  return { line, wrapper };
}

test('Twitch: wrapper text excludes the author name', () => {
  const { wrapper } = twitchMessage();
  assert.equal(selectors.getMessageText(wrapper, 'twitch'), 'sample message');
});

test('Twitch: the line element itself can be the observed node', () => {
  const { line } = twitchMessage();
  assert.equal(selectors.getMessageText(line, 'twitch'), 'sample message');
});

test('Twitch: falls back to text fragments without the author name', () => {
  const { line } = twitchMessage({ bodySelector: false });
  assert.equal(selectors.getMessageText(line, 'twitch'), 'sample message');
});

test('Twitch: a line with no body text yields an empty string', () => {
  const { line } = twitchMessage({ body: '', bodySelector: false });
  assert.equal(selectors.getMessageText(line, 'twitch'), '');
});

test('YouTube: live and normal message selectors are unchanged', () => {
  const live = {
    tagName: 'DIV',
    getAttribute: () => null,
    querySelector: selector => selector === '#message' ? { textContent: ' live message ' } : null,
  };
  const normal = {
    tagName: 'YTD-COMMENT-RENDERER',
    querySelector: selector => selector === '#content-text' ? { textContent: ' normal message ' } : null,
  };
  assert.equal(selectors.getMessageText(live, 'youtube'), 'live message');
  assert.equal(selectors.getMessageText(normal, 'youtube'), 'normal message');
});

globalThis.location = { hostname: 'twitch.tv' };
globalThis.document = { querySelector: () => null };

function state(word) {
  return {
    filterEnabled: true,
    bannedUsers: new Set(),
    violationCounter: new Map(),
    seenViolationKeys: new Set(),
    ngWords: [{ word, platform: 'twitch' }],
  };
}

test('Twitch: an NG word matching the author name does not hide the comment', () => {
  const { wrapper } = twitchMessage();
  const result = filter.processElement(wrapper, 'twitch', state('user_name'), () => {});
  assert.equal(result.removed, false);
});

test('Twitch: an NG word matching the body still hides the comment', () => {
  const { wrapper } = twitchMessage();
  const result = filter.processElement(wrapper, 'twitch', state('sample message'), () => {});
  assert.equal(result.removed, true);
});

test('Twitch: only numeric video routes select archive mode', t => {
  const location = globalThis.location;
  t.after(() => { globalThis.location = location; });
  for (const [pathname, expected] of [
    ['/videos/123', 'archive'], ['/videos/123/', 'archive'],
    ['/videos/123abc', 'live'], ['/channel/videos', 'live'], ['/channel', 'live'],
  ]) {
    globalThis.location = { hostname: 'www.twitch.tv', pathname };
    assert.equal(selectors.detectWatchMode(), expected, pathname);
  }
});

test('Twitch: replayed violations count once per video and ID, distinct posts still trigger a ban', t => {
  const location = globalThis.location;
  t.after(() => { globalThis.location = location; });
  globalThis.location = { hostname: 'www.twitch.tv', pathname: '/videos/123' };
  const settings = state('sample');
  const bans = [];
  function post(id) {
    const { line } = twitchMessage();
    line.getAttribute = name => name === 'data-message-id' ? id : name === 'data-timestamp-ms' ? '1000' : null;
    assert.equal(filter.processElement(line, 'twitch', settings, key => bans.push(key)).removed, true);
  }
  post('a');
  post('a');
  post('a');
  assert.equal([...settings.violationCounter.values()][0].length, 1);
  post('b');
  assert.deepEqual(bans, []);
  globalThis.location.pathname = '/videos/456';
  post('a');
  assert.deepEqual(bans, []);
  post('b');
  post('c');
  assert.deepEqual(bans, ['twitch\u001fuser_name']);
});

test('Twitch: live messages with reused DOM IDs still count separately', () => {
  const settings = state('sample');
  const bans = [];
  for (let i = 0; i < 3; i++) {
    const { line } = twitchMessage();
    line.id = 'reused';
    filter.processElement(line, 'twitch', settings, key => bans.push(key));
  }
  assert.deepEqual(bans, ['twitch\u001fuser_name']);
});

test('unmuting never turns muted history into fresh violations (#47)', () => {
  const settings = state('sample');
  const bans = [];
  const apply = line => filter.processElement(line, 'twitch', settings, key => bans.push(key));
  const rows = Array.from({length: 6}, (_, i) => twitchMessage({body: 'sample' + i}).line);
  rows.forEach(apply);
  assert.equal(bans.length, 1);
  settings.bannedUsers.clear();
  for (const row of rows) assert.equal(apply(row).reason, 'ng_word');
  assert.equal(bans.length, 1);
  assert.equal(settings.violationCounter.size, 0);
  for (let i = 0; i < 3; i++) apply(twitchMessage().line);
  assert.equal(bans.length, 2);
});

test('YouTube normal: rebuilt comments count once, separate permalinks count independently (#56)', t => {
  const location = globalThis.location;
  t.after(() => { globalThis.location = location; });
  globalThis.location = {hostname: 'www.youtube.com', search: '?v=abc'};
  for (const ids of [[null, null, null], ['a', 'a', 'a'], ['a', 'b', 'c']]) {
    const settings = state('sample');
    settings.ngWords[0].platform = 'youtube_normal';
    const bans = [];
    for (const id of ids) {
      const { line } = twitchMessage();
      line.tagName = 'YTD-COMMENT-RENDERER';
      line.getAttribute = key => key === 'data-timestamp-ms' ? '1000' : null;
      line.querySelector = sel => {
        if (sel === 'a#author-text') return {getAttribute: () => '/@alice'};
        if (sel === '#content-text') return {textContent: 'sample'};
        if (sel.includes('lc=') && id) return {getAttribute: () => '/watch?v=abc&lc=' + id};
        return null;
      };
      filter.processElement(line, 'youtube', settings, key => bans.push(key));
    }
    assert.equal(bans.length, ids[0] === ids[1] ? 0 : 1);
  }
});

test('muted comments without IDs leave a bounded set with no plaintext bodies (#75)', () => {
  const settings = state('unused');
  settings.bannedUsers.add('@muted');
  for (let i = 0; i < 4100; i++) {
    const { line } = twitchMessage();
    line.tagName = 'YTD-COMMENT-RENDERER';
    line.querySelector = selector => selector === 'a#author-text' ? { getAttribute: () => '/@muted' } :
      selector === '#content-text' ? { textContent: 'private fixture ' + i } : null;
    filter.processElement(line, 'youtube', settings, () => assert.fail('muted user banned again'));
  }
  assert.equal(settings.seenViolationKeys.size, 4096);
  assert.ok([...settings.seenViolationKeys].every(key => !key.includes('private fixture')));
});

test('sliding 15 minute window, boundary and reset after third strike', () => {
  const times = new Map();
  const hit = time => filter.strike(times, 'author', time);
  assert.equal(hit(0), false);
  assert.equal(hit(890000), false);
  assert.equal(hit(900000), false);
  assert.equal(hit(900001), true);
  assert.equal(hit(900002), false);
});

test('rescans and preferences never turn old posts into a ban', () => {
  const settings = state('sample');
  const fail = () => assert.fail('unexpected ban');
  for (let i = 0; i < 3; i++) {
    const { line } = twitchMessage();
    filter.processElement(line,'twitch',settings,fail,'live',false);
    filter.processElement(line,'twitch',settings,fail,'live');
    settings.preferences = { orders: true };
    filter.processElement(twitchMessage({body:'早くしろ'}).line,'twitch',settings,fail,'live');
    filter.processElement(twitchMessage().line,'twitch',settings,fail,'archive');
  }
  assert.equal(settings.violationCounter.size,0);
});

test('a full violation history does not disable strikes on the next stream (#121)', t => {
  const original = globalThis.location;
  t.after(() => { globalThis.location = original; });
  globalThis.location = new URL('https://www.twitch.tv/old');
  const settings = state('BAD');
  const bans = [];
  function post(id, fresh) {
    const {line} = twitchMessage({body:'BAD'});
    line.getAttribute = key => key === 'data-message-id' ? id : null;
    filter.processElement(line, 'twitch', settings, key => bans.push(key), 'live', fresh);
  }
  for (let i=0;i<4096;i++) post('old'+i, false);
  assert.equal(settings.seenViolationKeys.size, 4096);
  globalThis.location.pathname = '/new';
  for (let i=0;i<3;i++) post('new'+i, true);
  assert.equal(settings.seenViolationKeys.size, 3);
  assert.deepEqual(bans, ['twitch\u001fuser_name']);
});
