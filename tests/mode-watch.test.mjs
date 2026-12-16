import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function load(path) {
  const result = await build({ entryPoints: [path], bundle: true, write: false, platform: 'node', format: 'esm' });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}

const { createModeWatcher } = await load('src/content/mode-watch.ts');

test('remounts when the watch mode, iframe document, or watched container changes', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let mode = 'normal';
  let chatDocument = null;
  let container = {};
  const calls = [];
  const stop = createModeWatcher(
      () => ({ mode, chatDocument, container }),
      next => calls.push(next),
      1000,
      { mode, chatDocument, container },
  );

  t.mock.timers.tick(1000);
  assert.deepEqual(calls, []);

  mode = 'archive';
  chatDocument = {};
  container = {};
  t.mock.timers.tick(1000);
  assert.deepEqual(calls, ['archive']);

  t.mock.timers.tick(1000);
  assert.deepEqual(calls, ['archive'], 'unchanged snapshots must not remount');

  chatDocument = {};
  t.mock.timers.tick(1000);
  assert.deepEqual(calls, ['archive', 'archive'], 'a replaced iframe document must remount');

  container = {};
  t.mock.timers.tick(1000);
  assert.deepEqual(calls, ['archive', 'archive', 'archive'], 'a replaced comment/chat container must remount');

  t.mock.timers.tick(1000);
  assert.deepEqual(calls, ['archive', 'archive', 'archive'], 'an unchanged container must not remount again');

  stop();
  container = {};
  t.mock.timers.tick(1000);
  assert.deepEqual(calls, ['archive', 'archive', 'archive'], 'stopped watchers must not remount');
});

test('the initial snapshot still detects a mode change that happens before the first tick', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  let mode = 'archive';
  const calls = [];
  createModeWatcher(
      () => ({ mode, chatDocument: {}, container: {} }),
      next => calls.push(next),
      1000,
      { mode: 'normal', chatDocument: null, container: null },
  );

  t.mock.timers.tick(1000);
  assert.deepEqual(calls, ['archive']);
});

test('remounts when normal comments change alongside an unchanged replay (#48)', t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const snapshot = {mode: 'archive', chatDocument: {}, container: {}, normalContainer: null};
  const calls = [];
  const stop = createModeWatcher(() => ({...snapshot}), mode => calls.push(mode), 1000);
  snapshot.normalContainer = {};
  t.mock.timers.tick(2000);
  snapshot.normalContainer = {};
  t.mock.timers.tick(1000);
  stop();
  assert.deepEqual(calls, ['archive', 'archive']);
});
