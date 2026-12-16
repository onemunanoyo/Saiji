import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const en = await json('public/_locales/en/messages.json');
test('Japanese, English and Korean locales cover the same keys', async () => {
  for (const locale of ['ja','en','ko']) {
    const messages = await json(`public/_locales/${locale}/messages.json`);
    assert.deepEqual(Object.keys(messages).sort(),Object.keys(en).sort());
    for (const value of Object.values(messages)) assert.ok(value.message.trim());
    assert.ok(messages.ext_description.message.length <= 132);
  }
});
test('Options use localized strings and the default fallback is English', async () => {
  const source = await readFile('src/options/Options.tsx','utf8');
  assert.doesNotMatch(source.replace(/\/\/.*|\/\*.*?\*\//g,''),/[ぁ-んァ-ヶ一-龯]/);
  for(const match of source.matchAll(/\bt\('([^']+)'/g)) assert.ok(en[match[1]],match[1]);
  const manifest=await json('public/manifest.json');
  assert.deepEqual(manifest.host_permissions, ['*://*.youtube.com/*', '*://*.twitch.tv/*']);
  assert.doesNotMatch(JSON.stringify(manifest), /offscreen|unlimitedStorage|wasm|huggingface/);
  assert.equal(manifest.default_locale,'en');
  assert.equal(manifest.permissions.includes('tabs'),false);
});
test('Store ZIP contains the privacy notice without model or development assets', async t => {
  let bytes;
  const manifest = await json('public/manifest.json');
  try { bytes = await readFile(`release/Saiji-${manifest.version}-store.zip`); }
  catch { t.skip('Run npm run package:store to verify ZIP');return; }
  const files=unzipSync(bytes);
  assert.ok(files['manifest.json']);assert.ok(files['privacy.html']);
  assert.equal(JSON.parse(new TextDecoder().decode(files['manifest.json'])).version, manifest.version);
  for(const name of Object.keys(files)) assert.doesNotMatch(name,/^(runtime|inference|offscreen|model|models|logs|node_modules|\.venv)/);
  for(const name of Object.keys(files)) assert.doesNotMatch(name,/\.(onnx|safetensors|map|py)$/);
  assert.ok(bytes.length < 50 * 1024 * 1024);
});
