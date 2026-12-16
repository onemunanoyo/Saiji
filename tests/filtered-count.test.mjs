import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const result = await build({ entryPoints: ['src/content/filtered-count.ts'], bundle: true, write: false, format: 'esm' });
const { createFilteredCounter } = await import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
const row = (id, messageId) => ({ id, getAttribute: key => key === 'data-message-id' ? messageId : null });

test('replay IDs survive seeks, normal comment mounts and filter toggles, but not a different video', () => {
  const mount = createFilteredCounter();
  globalThis.location = new URL('https://www.youtube.com/watch?v=one');
  const count = mount('youtube', 'archive');
  assert.equal(count(row('a'), 'same'), true);
  globalThis.location.search = '?v=one&t=12';
  mount('youtube', 'normal');
  assert.equal(mount('youtube', 'archive')(row('a'), 'edited'), false);
  assert.equal(count(row('b'), 'same'), true);
  globalThis.location.search = '?v=two';
  assert.equal(mount('youtube', 'archive')(row('a'), 'same'), true);
});

test('Twitch VOD prefers message IDs over reused DOM IDs', () => {
  const mount = createFilteredCounter();
  globalThis.location = new URL('https://www.twitch.tv/videos/123');
  const count = mount('twitch', 'archive');
  const line = row('slot', 'a');
  assert.equal(count(line, 'same'), true);
  assert.equal(count(row('other', 'a'), 'same'), false);
  assert.equal(count(row('slot', 'b'), 'same'), true);
  globalThis.location.pathname = '/videos/456';
  assert.equal(mount('twitch', 'archive')(line, 'same'), true);
});

test('live, normal and ID-less archive messages retain per-element counting', () => {
  globalThis.location = new URL('https://www.youtube.com/watch?v=one');
  for (const mode of ['normal', 'live', 'archive']) {
    const count = createFilteredCounter()('youtube', mode);
    const id = mode === 'archive' ? '' : 'slot';
    const line = row(id);
    assert.equal(count(line, 'x'), true);
    assert.equal(count(line, 'x'), false);
    assert.equal(count(line, 'y'), true);
    assert.equal(count(row(id), 'y'), true);
  }
});

test('late ID transfers a counted hide and different IDs reuse a slot (#73, #74)', () => {
  globalThis.location = new URL('https://www.youtube.com/watch?v=one');
  const mount = createFilteredCounter();
  const slot = row('');
  assert.equal(mount('youtube', 'archive')(slot, 'msg'), true);
  slot.id = 'first';
  const count = mount('youtube', 'archive');
  assert.equal(count(slot, 'msg'), false);
  assert.equal(count(row('first'), 'msg'), false);
  slot.id = 'second';
  assert.equal(count(slot, 'msg'), true);
});

test('a safe intermediate row allows another hide, a stable ID prevents edit recounts (#78)', () => {
  globalThis.location = new URL('https://www.twitch.tv/channel');
  for (const id of [null, 'stable']) {
    const slot = row('slot', id);
    const count = createFilteredCounter()('twitch', 'live');
    assert.equal(count(slot, 'BAD'), true);
    assert.equal(count(slot, 'hi', false), false);
    assert.equal(count(slot, 'BAD'), !id);
  }
});

test('stable live ids dedupe rebuilds and replay identity upgrades without charging twice', () => {
  globalThis.location = new URL('https://www.twitch.tv/example');
  const mount = createFilteredCounter();
  const live = mount('twitch','live');
  assert.equal(live(row('a','p1'),'same'),true);
  assert.equal(live(row('b','p1'),'same'),false);
  const replay = mount('twitch','archive');
  const el = row('slot');
  assert.equal(replay(el,'same'),true);
  el.getAttribute = key => key === 'data-message-id' ? 'stable' : null;
  assert.equal(replay(el,'same'),false);
  assert.equal(replay(row('other','stable'),'same'),false);
});

test('normal comment changes on a reused row count once per ID, even across a stale SPA mount', () => {
  globalThis.location = new URL('https://www.youtube.com/watch?v=first');
  let id='a';
  const el={getAttribute:key => key === 'data-comment-id' ? id : null};
  const mount=createFilteredCounter();
  const count=mount('youtube','normal');
  assert.equal(count(el,'same'),true);
  id='b';
  assert.equal(count(el,'same'),true);
  location.search='?v=second';
  assert.equal(mount('youtube','normal')(el,'same'),false);
});
