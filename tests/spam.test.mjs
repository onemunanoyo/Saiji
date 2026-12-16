import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';

const bundle = await build({entryPoints:['src/content/spam.ts'], bundle:true, write:false, format:'esm'});
const { createRepeats, matchesTemplate } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].text).toString('base64'));
const long = '本日のイベントが始まりましたのでぜひ遊びに来てください。みなさまのお越しをお待ちしております。';

test('a phrase, a link and an active rule are required', () => {
  assert.equal(matchesTemplate('フォロワー販売中',1),false);
  assert.equal(matchesTemplate('公式サイト https://example.org',1),false);
  assert.equal(matchesTemplate('フォロワー販売中 https://example.org',1),true);
  const seasonal = [{phrase:/合言葉/,expires:100}];
  assert.equal(matchesTemplate('合言葉 https://example.org',99,seasonal),true);
  assert.equal(matchesTemplate('合言葉 https://example.org',100,seasonal),false);
});

test('repetition is per author, anchored and limited to varied long messages', () => {
  const { repeated, prune } = createRepeats();
  assert.equal(repeated('a',long,0),false);
  assert.equal(repeated('a',long+'！',100),true);
  assert.equal(repeated('b',long,100),false);
  assert.equal(repeated('a',long,14999),true);
  assert.equal(repeated('a',long,15000),false);
  for (const text of ['草','8'.repeat(60),long+' https://example.org']) {
    for (let i=0;i<5;i++) assert.equal(repeated('c',text,i),false);
  }
  prune(40000);
  assert.equal(repeated('b',long,200),false);
});
