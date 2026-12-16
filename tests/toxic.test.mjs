import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

async function load(path) {
  const result = await build({ entryPoints: [path], bundle: true, write: false, platform: 'node', format: 'esm' });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}
const policy = await load('src/shared/toxic.ts');
const content = await load('src/content/toxic.ts');
const ruleFilter = await load('src/content/filter.ts');
const background = await load('src/background/toxic.ts');
const zero = () => Object.fromEntries(policy.TOXIC_LABELS.map(label => [label, 0]));

test('benchmark preset matches max of first five at frozen threshold', () => {
  const enabled = { ...policy.DEFAULT_TOXIC_SETTINGS, enabled: true };
  for (const label of policy.TOXIC_LABELS) {
    const scores = zero(); scores[label] = 0.005039215087890625;
    assert.equal(policy.matchingLabels(scores, enabled).length, policy.TOXIC_LABELS.indexOf(label) < 5 ? 1 : 0);
  }
  assert.deepEqual(policy.matchingLabels({ ...zero(), toxicity: 1 }, policy.DEFAULT_TOXIC_SETTINGS), []);
});

test('invalid settings and incomplete or nonfinite scores are rejected', () => {
  assert.deepEqual(policy.cleanToxicSettings({ enabled: true, thresholds: { threat: -1, spam: NaN, pigeon: 2, harassment: 0.9 } }),
      { enabled: true, backend: 'auto', downloadMissingModel: true, thresholds: { harassment: 0.9 } });
  assert.equal(policy.parseScores({ threat: 1 }), null);
  assert.equal(policy.parseScores({ ...zero(), threat: NaN }), null);
  assert.equal(policy.parseScores({ ...zero(), spam: '0.8' }), null);
});

function element(text = 'hello') {
  const styleValues = new Map();
  return {
    tagName: 'DIV', isConnected: true, text, dataset: {}, getAttribute: () => null,
    querySelector(selector) { return selector === '#message' ? { textContent: this.text } : null; },
    style: {
      getPropertyValue: key => styleValues.get(key)?.value ?? '',
      getPropertyPriority: key => styleValues.get(key)?.priority ?? '',
      setProperty: (key, value, priority = '') => styleValues.set(key, { value, priority }),
    },
  };
}
const state = () => ({ filterEnabled: true, toxicSettings: { enabled: true, thresholds: { threat: 0.6 } },
  bannedUsers: new Set(), violationCounter: new Map(), ngWords: [] });
const tick = () => new Promise(resolve => setImmediate(resolve));

after(() => background.pruneExpiredCache(Number.MAX_SAFE_INTEGER));

test('AI hides once, restores on disable, and adds no violation or ban', async () => {
  content.invalidateToxic();
  let calls = 0, filtered = 0;
  globalThis.chrome = { runtime: { sendMessage: async () => { calls++; return { ok: true, scores: { ...zero(), threat: 0.9 } }; } } };
  const node = element(), s = state();
  content.checkToxic(node, 'youtube', s, () => filtered++);
  content.checkToxic(node, 'youtube', s, () => filtered++);
  await tick();
  assert.equal(calls, 1);
  assert.equal(filtered, 1);
  assert.equal(node.style.getPropertyValue('display'), 'none');
  assert.equal(s.violationCounter.size, 0);
  assert.equal(s.bannedUsers.size, 0);
  content.invalidateToxic();
  assert.equal(node.style.getPropertyValue('display'), '');
});

test('pending AI results are ignored after remount, text reuse, removal, or filter disable', async () => {
  for (const invalidate of [() => content.invalidateToxic(), node => { node.text = 'changed'; },
    node => { node.isConnected = false; }, (_node, s) => { s.filterEnabled = false; }]) {
    content.invalidateToxic();
    let resolve;
    globalThis.chrome = { runtime: { sendMessage: () => new Promise(r => { resolve = r; }) } };
    const node = element(), s = state();
    content.checkToxic(node, 'youtube', s, () => assert.fail('stale result applied'));
    invalidate(node, s);
    resolve({ ok: true, scores: { ...zero(), threat: 1 } });
    await tick();
    assert.equal(node.style.getPropertyValue('display'), '');
  }
});

test('unavailable or malformed server leaves comments visible; NG-hidden comments are preserved', async () => {
  for (const response of [{ ok: false, error: 'unavailable' }, { ok: true, scores: {} }]) {
    content.invalidateToxic();
    globalThis.chrome = { runtime: { sendMessage: async () => response } };
    const node = element();
    content.checkToxic(node, 'youtube', state(), () => assert.fail('failed response hid comment'));
    await tick();
    assert.equal(node.style.getPropertyValue('display'), '');
  }
  content.invalidateToxic();
  globalThis.chrome = { runtime: { sendMessage: async () => ({ ok: true, scores: { ...zero(), threat: 1 } }) } };
  const node = element();
  content.checkToxic(node, 'youtube', state(), () => {});
  await tick();
  delete node.dataset.saijiToxic; // NGワード/手動ミュートが非表示を引き継ぐ
  content.invalidateToxic();
  assert.equal(node.style.getPropertyValue('display'), 'none');
});

test('reused AI-hidden DOM nodes are restored before classifying new text', async () => {
  content.invalidateToxic();
  globalThis.chrome = { runtime: { sendMessage: async () => ({ ok: true, scores: { ...zero(), threat: 1 } }) } };
  const node = element();
  content.checkToxic(node, 'youtube', state(), () => {});
  await tick();
  assert.equal(node.style.getPropertyValue('display'), 'none');
  node.text = 'new safe comment';
  globalThis.chrome.runtime.sendMessage = async () => ({ ok: true, scores: zero() });
  content.checkToxic(node, 'youtube', state(), () => {});
  await tick();
  assert.equal(node.style.getPropertyValue('display'), '');
});

function mockBackground(enabled, sendMessage) {
  globalThis.chrome = {
    storage: { local: { get: async () => ({ toxicSettings: { enabled, backend: 'wasm', thresholds: {} } }) } },
    tabs: { query: async () => [{ url: 'https://www.youtube.com/watch?v=test' }] },
    offscreen: { hasDocument: async () => true },
    runtime: { sendMessage },
  };
  globalThis.fetch = () => assert.fail('background must not send comments over HTTP');
}
test('background uses the internal worker, caches scores, and handles failures', async () => {
  let requests = 0;
  const send = async message => {
    requests++;
    assert.equal(message.target, 'saiji-inference');
    assert.equal(message.preference, 'wasm');
    assert.equal(message.text, 'cache test');
    return { ok: true, scores: zero() };
  };
  mockBackground(false, send);
  assert.equal((await background.judgeToxic('cache test')).error, 'disabled');
  mockBackground(true, send);
  assert.equal((await background.judgeToxic('cache test')).ok, true);
  assert.equal((await background.judgeToxic('cache test')).ok, true);
  assert.equal(requests, 1);
  chrome.runtime.sendMessage = async () => { throw Error('worker failed'); };
  assert.equal((await background.judgeToxic('timeout test')).error, 'unavailable');
  chrome.runtime.sendMessage = async () => ({ ok: true, scores: { threat: 1 } });
  assert.equal((await background.judgeToxic('bad scores')).error, 'invalid_scores');
});
test('background bounds pending inference requests to 32', async () => {
  const releases = [];
  mockBackground(true, () => new Promise(resolve => releases.push(() => resolve({ ok: true, scores: zero() }))));
  const pending = Array.from({ length: 32 }, (_, i) => background.judgeToxic(`busy ${i}`));
  await tick();
  assert.equal((await background.judgeToxic('overflow')).error, 'busy');
  releases.forEach(release => release());
  assert.ok((await Promise.all(pending)).every(result => result.ok));
});

test('target matching accepts YouTube/Twitch but rejects lookalike hosts', () => {
  assert.equal(background.isToxicTarget('https://www.youtube.com/watch?v=x'), true);
  assert.equal(background.isToxicTarget('https://m.twitch.tv/channel'), true);
  assert.equal(background.isToxicTarget('https://www.youtube.com/live/example'), true);
  assert.equal(background.isToxicTarget('https://www.twitch.tv/videos/1234'), true);
  for (const url of [
    'https://www.youtube.com/',
    'https://www.youtube.com/feed/subscriptions',
    'https://music.youtube.com/watch?v=x',
    'https://studio.youtube.com/',
    'https://www.twitch.tv/directory',
  ]) assert.equal(background.isToxicTarget(url), false, url);
  assert.equal(background.isToxicTarget('https://youtube.com.evil.example/'), false);
  assert.equal(background.isToxicTarget('https://example.com/?youtube.com'), false);
});
test('no target or disabled global filter prevents model creation', async () => {
  mockBackground(true, () => assert.fail('must not create inference request'));
  chrome.tabs.query = async () => [];
  assert.equal((await background.toxicHealth()).error, 'idle');
  assert.equal((await background.judgeToxic('idle comment')).error, 'idle');
  chrome.tabs.query = async () => [{ url: 'https://twitch.tv/channel', discarded: true }];
  assert.equal((await background.toxicHealth()).error, 'idle');
  chrome.tabs.query = async () => [{ url: 'https://youtube.com/watch?v=x' }];
  chrome.storage.local.get = async () => ({ toxicSettings: { enabled: true }, filterEnabled: false });
  assert.equal((await background.toxicHealth()).error, 'idle');
});
test('last target removal releases worker and host but leaves persistent model cache untouched', async () => {
  let disposals=0,closed=0;
  mockBackground(true, async message => { assert.equal(message.action, 'dispose'); disposals++;return {ok:true}; });
  chrome.offscreen.closeDocument=async()=>{closed++;};
  await background.reconcileToxicLifecycle();
  assert.equal(closed,0);
  chrome.tabs.query=async()=>[];
  await background.reconcileToxicLifecycle();
  assert.equal(disposals,1);assert.equal(closed,1);
});
test('disabled AI releases model even with a target tab still open', async () => {
  let closed=0;
  mockBackground(false,async()=>({ok:true}));
  chrome.offscreen.closeDocument=async()=>{closed++;};
  await background.reconcileToxicLifecycle();
  assert.equal(closed,1);
});

test('rule-hidden comments never reach inference, including repeated DOM processing', async () => {
  content.invalidateToxic();
  globalThis.document={querySelector:()=>null};globalThis.location={hostname:'youtube.com'};
  globalThis.chrome={runtime:{sendMessage:()=>assert.fail('rule-hidden text sent to classifier')}};
  const s=state();s.ngWords=[{word:'blocked',platform:'both'}];
  const node=element('blocked comment');
  assert.equal(ruleFilter.processElement(node,'youtube',s,()=>{}).removed,true);
  content.checkToxic(node,'youtube',s,()=>assert.fail('AI counted a rule removal'));
  content.checkToxic(node,'youtube',s,()=>assert.fail('AI counted a repeated rule removal'));
  await tick();assert.equal(node.style.getPropertyValue('display'),'none');
});
test('comments hidden by a parent thread never reach inference', async () => {
  content.invalidateToxic();
  globalThis.chrome={runtime:{sendMessage:()=>assert.fail('hidden child sent to classifier')}};
  const parent=element();parent.style.setProperty('display','none','important');
  const child=element('child comment');child.parentElement=parent;
  content.checkToxic(child,'youtube',state(),()=>assert.fail('hidden child counted'));
  await tick();
});
test('visible comments surviving rules still reach inference', async () => {
  content.invalidateToxic();
  globalThis.document={querySelector:()=>null};globalThis.location={hostname:'youtube.com'};
  let calls=0;globalThis.chrome={runtime:{sendMessage:async()=>{calls++;return {ok:true,scores:zero()};}}};
  const s=state();s.ngWords=[{word:'blocked',platform:'both'}];const node=element('ordinary comment');
  assert.equal(ruleFilter.processElement(node,'youtube',s,()=>{}).removed,false);
  content.checkToxic(node,'youtube',s,()=>assert.fail('safe comment hidden'));await tick();
  assert.equal(calls,1);assert.equal(node.style.getPropertyValue('display'),'');
});
test('a parent hidden while inference is pending prevents an AI hide or count', async () => {
  content.invalidateToxic();let resolve;
  globalThis.chrome={runtime:{sendMessage:()=>new Promise(r=>{resolve=r;})}};
  const parent=element();const child=element();child.parentElement=parent;let counted=0;
  content.checkToxic(child,'youtube',state(),()=>counted++);
  parent.style.setProperty('display','none','important');
  resolve({ok:true,scores:{...zero(),threat:1}});await tick();
  assert.equal(counted,0);assert.equal(child.dataset.saijiToxic,undefined);
});

test('cache entries expire even when no subsequent comments are judged', async t => {
  background.pruneExpiredCache(Number.MAX_SAFE_INTEGER);
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  mockBackground(true, async () => ({ ok: true, scores: zero() }));
  await background.judgeToxic('prune test');
  t.mock.timers.tick(59_999);
  assert.equal(background.toxicCacheSize(), 1);
  t.mock.timers.tick(1);
  assert.equal(background.toxicCacheSize(), 0);
});

test('restoring rule-hidden comments returns their original display and does not recount violations', () => {
  globalThis.document = { querySelector: () => null };
  globalThis.location = { hostname: 'youtube.com' };
  const node = element('blocked');
  const query = node.querySelector.bind(node);
  node.querySelector = selector => selector === '#author-name' ? { textContent: 'user' } : query(selector);
  node.style.setProperty('display', 'inline-block', 'important');
  const filterState = state();
  filterState.ngWords = [{word: 'blocked', platform: 'both'}];
  for (let i = 0; i < 3; i++) {
    assert.equal(ruleFilter.processElement(node, 'youtube', filterState, () => assert.fail('duplicate violation')).removed, true);
    assert.equal(node.style.getPropertyValue('display'), 'none');
    ruleFilter.restoreRuleHidden();
    assert.equal(node.style.getPropertyValue('display'), 'inline-block');
    assert.equal(node.style.getPropertyPriority('display'), 'important');
  }
  assert.equal(filterState.violationCounter.get('user'), 1);
});

test('platform-scoped ban keys keep legacy entries active on both services', () => {
  globalThis.document = { querySelector: () => null };
  const comment = (text) => {
    const node = element(text);
    node.matches = () => false;
    node.style.setProperty('display', 'inline-block', 'important');
    return node;
  };
  const youtube = comment('hello');
  const youtubeQuery = youtube.querySelector.bind(youtube);
  youtube.querySelector = selector => selector === '#author-name' ? { textContent: 'alice' } : youtubeQuery(selector);
  const twitch = comment('hello');
  twitch.getAttribute = () => null;
  const twitchQuery = twitch.querySelector.bind(twitch);
  twitch.querySelector = selector => selector === '[data-a-user]' ? { closest: () => null, getAttribute: () => 'alice' } : twitchQuery(selector);

  globalThis.location = { hostname: 'youtube.com' };
  const scoped = { ...state(), bannedUsers: new Set(['youtube\u001falice']) };
  assert.equal(ruleFilter.processElement(youtube, 'youtube', scoped, () => {}).reason, 'blacklisted');
  globalThis.location = { hostname: 'twitch.tv' };
  assert.equal(ruleFilter.processElement(twitch, 'twitch', scoped, () => {}).removed, false);

  const legacy = { ...state(), bannedUsers: new Set(['alice']) };
  assert.equal(ruleFilter.processElement(twitch, 'twitch', legacy, () => {}).reason, 'blacklisted');
  globalThis.location = { hostname: 'youtube.com' };
  assert.equal(ruleFilter.processElement(youtube, 'youtube', legacy, () => {}).reason, 'blacklisted');
});

test('AI retries discarded results after reattachment or parent reveal (#76)', async () => {
  for (const detached of [false, true]) {
    content.invalidateToxic();
    let calls = 0, counted = 0;
    globalThis.chrome = {runtime: {sendMessage: async () => {
      calls++;
      return {ok: true, scores: {...zero(), threat: 1}};
    }}};
    const node = element(), parent = element();
    node.parentElement = parent;
    const run = () => content.checkToxic(node, 'youtube', state(), () => counted++);
    run();
    if (detached) node.isConnected = false;
    else parent.hidden = true;
    await tick();
    assert.equal(counted, 0);
    node.isConnected = true;
    parent.hidden = false;
    if (!detached) assert.equal(content.resumeToxic(parent), true);
    run();
    await tick();
    assert.equal(calls, 2);
    assert.equal(counted, 1);
  }
});

test('old AI requests cannot clear or apply over a newer matching snapshot (#76)', async () => {
  content.invalidateToxic();
  const requests = [];
  globalThis.chrome = {runtime: {sendMessage: () => new Promise(resolve => requests.push(resolve))}};
  const node = element();
  let counted = 0;
  for (const text of ['a', 'b', 'a']) {
    node.text = text;
    content.checkToxic(node, 'youtube', state(), () => counted++);
  }
  requests[0]({ok: true, scores: {...zero(), threat: 1}});
  requests[1]({ok: false});
  await tick();
  assert.equal(counted, 0);
  requests[2]({ok: true, scores: {...zero(), threat: 1}});
  await tick();
  assert.equal(counted, 1);
});

test('AI re-hides site redraws once and restores the latest site style (#77)', async () => {
  content.invalidateToxic();
  let calls = 0, counted = 0;
  globalThis.chrome = {runtime: {sendMessage: async () => {
    calls++;
    return {ok: true, scores: {...zero(), threat: 1}};
  }}};
  const node = element();
  const run = () => content.checkToxic(node, 'youtube', state(), () => counted++);
  run();
  await tick();
  node.style.setProperty('display', 'block');
  run();
  assert.equal(node.style.getPropertyValue('display'), 'none');
  node.style.setProperty('display', 'flex', 'important');
  content.refreshToxicDisplay(node);
  content.refreshToxicDisplay(node);
  await tick();
  assert.equal(node.style.getPropertyValue('display'), 'none');
  assert.deepEqual([calls, counted], [1, 1]);
  content.invalidateToxic();
  assert.equal(node.style.getPropertyValue('display'), 'flex');
  assert.equal(node.style.getPropertyPriority('display'), 'important');
});
