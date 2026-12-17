import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function load(path) {
  const result = await build({ entryPoints: [path], bundle: true, write: false, platform: 'node', format: 'esm' });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}

const storage = await load('src/shared/storage.ts');

function mockStorage(payload) {
  globalThis.chrome = {
    storage: {
      local: {
        get: async key => key == null ? payload : ({ [key]: payload[key] }),
      },
    },
  };
}

test('migrates v1.0 string entries and drops malformed NG words', async () => {
  mockStorage({
    ngWords: [
      'legacy_word',
      '  spaced  ',
      { word: 'live_word', platform: 'youtube' },
      null,
      {},
      { word: '   ', platform: 'both' },
      { word: 'bad_platform', platform: 'nope' },
    ],
  });

  assert.deepEqual(await storage.getStorage('ngWords'), [
    { word: 'legacy_word', platform: 'both' },
    { word: 'spaced', platform: 'both' },
    { word: 'live_word', platform: 'youtube_live' },
  ]);
});

test('cleans NG words through getStorageAll as well', async () => {
  mockStorage({ ngWords: ['legacy_word', { word: 'twitch_word', platform: 'twitch' }] });

  const all = await storage.getStorageAll();
  assert.deepEqual(all.ngWords, [
    { word: 'legacy_word', platform: 'both' },
    { word: 'twitch_word', platform: 'twitch' },
  ]);
  assert.equal(all.filterEnabled, true);
  assert.equal(all.toxicSettings, undefined);
});

test('background serializes concurrent list mutations and filtered counts', async () => {
  const store = { ngWords: ['legacy'] };
  const yieldTurn = () => new Promise(resolve => setImmediate(resolve));
  const event = () => ({ addListener() {} });
  let receive;
  globalThis.chrome = {
    runtime: {
      onInstalled: event(), onStartup: event(),
      onMessage: { addListener(listener) { receive = listener; } },
    },
    alarms: { onAlarm: event() },
    tabs: { onCreated: event(), onRemoved: event(), onUpdated: event(), query: async () => [] },
    offscreen: { hasDocument: async () => false },
    webNavigation: { onHistoryStateUpdated: event() },
    storage: {
      onChanged: event(),
      local: {
        async get(key) {
          const snapshot = structuredClone({ [key]: store[key] });
          await yieldTurn();
          return snapshot;
        },
        async set(changes) {
          await yieldTurn();
          Object.assign(store, structuredClone(changes));
        },
      },
    },
  };
  await load('src/background/index.ts');
  const send = message => new Promise(resolve => receive(message, {}, resolve));
  const words = ['alpha', 'beta'].map(word => ({ word, platform: 'both' }));
  const updates = await Promise.all([
    ...words.map(word => send({ type: 'ADD_NG_WORD', word })),
    ...['one', 'two'].map(authorId => send({ type: 'ADD_TO_BLACKLIST', authorId })),
    send({ type: 'COUNT_FILTERED' }),
    send({ type: 'COUNT_FILTERED' }),
  ]);
  assert.deepEqual(updates.slice(0, 4), Array(4).fill({ ok: true }));
  assert.deepEqual(store.ngWords, [{ word: 'legacy', platform: 'both' }, ...words]);
  assert.deepEqual(store.bannedIds, ['one', 'two']);
  assert.deepEqual(await send({ type: 'GET_STATS' }), { filtered: 2, banned: 2 });
  await Promise.all(['orders', 'ranking'].map(key => send({ type: 'SET_OPTION', key, value: true })));
  assert.equal(store.preferences.orders && store.preferences.ranking && store.preferences.insults, true);
  assert.equal((await send({ type: 'SET_OPTION', key: 'unknown', value: true })).ok, false);
});

test('automatic mutes expire independently after seven days, manual and old entries persist', async () => {
  const db = { bannedIds: ['old'], legacyMutes: ['old'] };
  mockStorage(db);
  chrome.storage.local.set = async changes => Object.assign(db, structuredClone(changes));
  const week = 7 * 24 * 60 * 60 * 1000;
  await storage.updateMute('first', 'auto', 100);
  await storage.updateMute('second', 'auto', 300);
  await storage.updateMute('manual', 'auto', 100);
  await storage.updateMute('manual', 'manual', 200);
  await storage.updateMute('manual', 'auto', 400);
  await storage.expireMutes(week + 99);
  assert.deepEqual(db.bannedIds, ['old','first','second','manual']);
  await storage.expireMutes(week + 100);
  assert.deepEqual(db.bannedIds, ['old','second','manual']);
  await storage.updateMute('second','remove');
  await storage.expireMutes(week * 2);
  assert.deepEqual(db.bannedIds, ['old','manual']);
  assert.deepEqual(db.autoMutes, []);
});

test('upgrade only fills missing keys and never reclassifies later mutes', async () => {
  const original = { ngWords: [' old ', { future: true }], bannedIds: ['old'],
    filterEnabled: false, commentLockEnabled: true };
  const data = structuredClone(original);
  mockStorage(data);
  chrome.storage.local.set = async patch => Object.assign(data, structuredClone(patch));
  await storage.initializeStorage();
  for (const [key, value] of Object.entries(original)) assert.deepEqual(data[key], value);
  assert.deepEqual(data.legacyMutes, ['old']);
  data.bannedIds.push('new');
  data.superChat = 'hidden';
  await storage.initializeStorage();
  assert.deepEqual(data.legacyMutes, ['old']);
  assert.equal(data.superChat, 'hidden');
});
