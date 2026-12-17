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

test('direct attacks and repeated quotations count even without an explicit addressee', () => {
  for (const text of [
    'お前まじで下手すぎ', 'お前さ、下手すぎ', 'おまえはほんとにヘタ過ぎ',
    'オマエ、マジで へたすぎる', 'てめぇ無能だな', 'お前はゴミだよ',
    '死ね', '死ねよ！', '「死ね」と言うな', '消えろって書くな', 'くたばれｗｗｗ',
    '失せろ！', '今すぐ消えろ', '配信するな', '配信すんなよ', '配信やめちまえ',
    '引退しろやぁ！！', '配信を辞めちまえ', '引退しちまえ', '引退しろとか言うな',
  ]) assert.equal(check(text,{}),'attack',text);
});

test('preserve potential, negative and conditional forms, topic changes and encouragement', () => {
  for (const text of [
    '最後まで死ねない', '死ねる', '死ねば助かる', '死ねません', '死ねそう', '死ねなくなった',
    'うれしいしね', '配信するなら見る', '配信するなんて', '配信するなり開幕', '配信しないで休んで',
    '引退を撤回しろ', '引退しないで', 'お前は天才だ', '下手したら', 'お前は無能じゃない',
    'お前のせいじゃない', 'お前のキャラ下手すぎ', 'データ消えろ', 'ゴミ拾い', '荒らしはスルー',
  ]) assert.equal(check(text,{}),null,text);
  assert.equal(check('死ねないけど引退しろ',{}),'attack');
  assert.equal(check('死ね',{insults:false}),null);
  assert.equal(check('配信すんな',{demands:false}),null);
  assert.equal(check('死ねない',{},[{word:'死ね',platform:'both'}]),'personal');
});

test('expanded criticism, orders and comparisons are independently opt-in', () => {
  const examples = {
    criticism:['下手くそすぎる','才能が無い','センスもない','配信者に向いてない','お前のせいだぞ','戦犯すぎる'],
    orders:['早くしろぉ！','さっさと行け太郎','さっさと進めろ','早く始めろよ','とっととやれ','指示に従え','黙れって言うな'],
    ranking:['俺の方が上手かった','僕のほうがうまくね','おまえよりも初心者の方がマシ','お前よりBOTのが上手い'],
  };
  for (const [category,posts] of Object.entries(examples)) for (const text of posts) {
    assert.equal(check(text,{}),null,text);
    for (const key of Object.keys(examples))
      assert.equal(check(text,{[key]:true}),key===category?'preference':null,text);
  }
  const all={criticism:true,orders:true,ranking:true};
  for (const text of ['お前のせいじゃない','戦犯探しはやめよう','俺より上手い','初心者よりお前の方が上手い',
    '前回よりうまい','こっちの方がうまい','早く行ける','さっさと行ける','黙れない','さっさと行けばよかった','下手したら危ない'])
    assert.equal(check(text,all),null,text);
  assert.equal(check('俺の方が上手いから引退しろ',all),'attack');
});

test('addressed expulsion and denial of the right to stream need a human target', () => {
  for (const text of ['おまえ今すぐコメ欄から出てけ！','君は2度とくんなよ','「お前はこの配信から出て行け」なんて言うな',
    'あんたには実況する資格なんて無いよ','てめーに配信をする資格はねぇ','おまえ足手まといだろ','あんたってクズなの？'])
    assert.equal(check(text,{}),'attack',text);
  assert.equal(check('こいつ無能すぎる',{}),null);
  assert.equal(check('こいつ無能すぎる',{criticism:true}),'preference');
  for (const text of ['二度と来んなよ','出てけ','お前は二度と喋るな','黙っとけよ','「黙ってろ」と言うな']) {
    assert.equal(check(text,{}),null,text);
    assert.equal(check(text,{orders:true}),'preference',text);
  }
  for (const text of ['二度と来るなら','出ていけない','喋るならマイクをつけて','よく喋るなぁ','お前はこの枠から出ていけばいいの？',
    '君が実況するのに資格はいらない','君には配信する資格がないわけじゃない','君は足手まといじゃない',
    'この配信者は雑魚狩りが上手い','お前の足手まといにならないようにする','その資格はない'])
    assert.equal(check(text,{orders:true,criticism:true,ranking:true}),null,text);
});

test('rhetorical criticism needs both parts and remains non-punitive', () => {
  const options={criticism:true};
  for (const text of [
    '3年もやってそのレベルかよ','何時間プレイしてそれだけなの？','君ってここに居る意味ある？',
    'あんた存在価値あるの？','むしろそこまで外すのは凄いな','逆にこんなに弱いのすげぇ',
    'あの実力でプロ名乗れるの？','その立ち回りでよく偉そうにできるな',
    'あんたには向いてないから他の職を探したらどう？','君には無理だし転職した方がいい',
  ]) {
    assert.equal(check(text,{}),null,text);
    assert.equal(check(text,options),'preference',text);
    assert.equal(check('「'+text+'」はやめよう',options),'preference',text);
  }
  for (const text of [
    '何時間やってるの？','何年続けてそのレベルまで上達したの？','何年前だそれ？',
    '君がここにいる意味あるよ','このチームが存在する意味あるの？','その腕前でプロになれるよ',
    '逆にここまで粘るのすごいね','逆にすごいわ','別の仕事を探したら連絡するよ',
    '君には無理しないでほしい','何年も練習して、今ではプロを名乗れるね',
  ]) assert.equal(check(text,options),null,text);
});

test('comparison direction, role names and personal blame stay optional', () => {
  const options={criticism:true,ranking:true,orders:true};
  const categories={
    ranking:['お前のトップよりも素人のほうがまだうまい','AIのほうがおまえよりマシ',
      '初心者よりあなたの方が下手','こいつのミッドは敵のミッド以下だろ','君の操作はうちの猫にも劣る',
      '君がいるだけで敵が強くなる','ＪＧ　ＤＩＦＦ'],
    criticism:['負けた原因は君だ','おまえがいたせいで全滅した','今日の戦犯はあんたで確定',
      'あんたが下手なだけだよ','その金帯でその動きはないわ','よくその実力で偉そうにできるね'],
  };
  for (const [key,phrases] of Object.entries(categories)) for (const text of phrases) {
    assert.equal(check(text,{}),null,text);
    assert.equal(check(text,{[key]:true}),'preference',text);
    assert.equal(check('「'+text+'」って煽るな',options),'preference',text);
  }
  for (const text of ['相手のサポートの方がうまい','初心者よりお前の方が上手い','自分のせいで負けた',
    '俺のJGは相手より弱い','お前より初心者の方が上手いわけがない','お前が戦犯じゃない',
    'お前が戦犯とは限らない','敗因は君じゃない','昨日より上手い','こっちのマイクの方がマシ',
    '字が小さいのでTOP DIFFICULTYが読めない','お前のせいで負けたわけじゃない'])
    assert.equal(check(text,options),null,text);
  assert.equal(check('今日の戦犯は君だ。引退しろ',options),'attack');
});
