import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['src/shared/rules.ts'], bundle: true, write: false, format: 'esm' });
const { decide, preferences } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const check = (text, options, words = []) => decide(text, words, 'youtube', 'live', preferences(options));

test('all 108 combinations and quoted attacks are blocked before preferences', () => {
  for (const a of ['お前','おまえ','オマエ'])
    for (const b of ['', 'マジで','本当に','さすがに'])
      for (const c of ['下手','へた','ヘタ'])
        for (const d of ['すぎ','過ぎ','すぎる'])
          assert.equal(check(a+b+c+d,{criticism:true}), 'attack');
  for (const text of ['引退しろとか言うな', '配信を辞めろ', '下手したら引退しろって言われそう'])
    assert.equal(check(text), 'attack');
});

test('preserve meaning, including comparison direction and user scope', () => {
  for (const text of ['俺下手すぎ','お前うますぎ','俺より上手い','下手したら','引退を撤回しろ','配信を見るのやめろ','荒らしに構うな','バカンス'])
    assert.equal(check(text), null);
  assert.equal(check('俺の方が上手い',{ranking:true}), 'preference');
  assert.equal(check('早くしろ',{orders:true}), 'preference');
  assert.equal(check('引退しろ',{demands:false}), null);
  const words = [{word:'バカ',platform:'youtube_live'}];
  assert.equal(check('バ☆カ',{},words), null);
  assert.equal(check('バ☆カ',{looseSpacing:true},words), 'personal');
  assert.equal(decide('バカ',words,'youtube','normal'),null);
  assert.equal(check('引退しろ',{demands:false},[{word:'引退',platform:'both'}]),'personal');
  assert.equal(preferences({insults:'false'}).insults,true);
});
