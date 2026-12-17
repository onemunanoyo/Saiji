import * as esbuild from 'esbuild';
import { cp, readdir, rm, readFile, writeFile } from 'fs/promises';
import { dirname, resolve } from 'node:path';
import {
  assertInside,
  assertNoSymlinkComponents,
  assertNoSymlinksRecursive,
  assertNotSymlink,
} from './tools/safe-path.mjs';

const watch = process.argv.includes('--watch');
const store = process.argv.includes('--store');
const output = store ? 'release/extension' : 'dist';
const prod = store || process.env.NODE_ENV === 'production';

const common = {
  bundle:    true,
  minify:    prod,
  sourcemap: !prod,
  target:    ['chrome120'],
  platform:  'browser',
  define: {
    'process.env.NODE_ENV': prod ? '"production"' : '"development"',
  },
};

const entryPoints = [
  { in: 'src/content/index.ts',   out: output + '/content/index' },
  { in: 'src/background/index.ts', out: output + '/background/index' },
  { in: 'src/popup/index.tsx',    out: output + '/popup/index' },
  { in: 'src/options/index.tsx',  out: output + '/options/index' },
];

async function copyPublic() {
  const outputPath = resolve(output);
  const releasePath = resolve('release');

  if (store) {
    // Fixed generated output under this repository; never delete dist or source assets.
    const target = resolve(output);
    assertInside(releasePath, target, 'Store output');
    if (dirname(target) !== releasePath || target !== resolve(releasePath, 'extension')) throw Error('Unsafe output path');
    // resolve() is lexical: reject a symlink anywhere between release and the target.
    await assertNoSymlinkComponents(releasePath, 'release');
    await assertNoSymlinkComponents(target, 'Store output');
    await assertNoSymlinksRecursive(target, 'Store output');
    await rm(target, { recursive: true, force: true });
  }

  // A symlinked dist/release/extension or a stale symlink below it would redirect
  // writeFile/cp/esbuild outside the repository. Refuse before writing anything.
  await assertNoSymlinkComponents(outputPath, 'output');
  await assertNoSymlinksRecursive(outputPath, 'output');
  for (const input of ['public']) {
    await assertNoSymlinksRecursive(input, input);
  }
  await assertNotSymlink('LICENSE', 'LICENSE');
  if (!store) {
    for (const legacy of ['inference', 'offscreen.html', 'runtime', 'model', 'licenses']) {
      await rm(resolve(outputPath, legacy), { recursive: true, force: true });
    }
  }
  await cp('public', output, { recursive: true });
  await cp('LICENSE', output + '/LICENSE.txt');
  const notices = [];
  const visited = new Set();
  async function collect(name) {
    if (visited.has(name)) return;
    visited.add(name);
    const directory = 'node_modules/' + name;
    const info = JSON.parse(await readFile(directory + '/package.json', 'utf8'));
    let license = '';
    for (const file of await readdir(directory)) if (/^licen[cs]e(?:\.|$)/i.test(file)) { license = await readFile(directory + '/' + file, 'utf8'); break; }
    notices.push(`${name}@${info.version} — ${info.license}\n${license || 'Upstream: ' + JSON.stringify(info.repository)}\n`);
    for (const dependency of Object.keys(info.dependencies ?? {})) await collect(dependency);
  }
  const project = JSON.parse(await readFile('package.json', 'utf8'));
  for (const name of Object.keys(project.dependencies)) await collect(name);
  await writeFile(output + '/THIRD_PARTY_NOTICES.txt', notices.join('\n---\n'));
  console.log('[saiji] public/ → ' + output);
}

async function build() {
  await copyPublic();

  if (watch) {
    const ctxs = await Promise.all(
      entryPoints.map(({ in: entryPoint, out: outfile }) =>
        esbuild.context({ ...common, format: 'iife', entryPoints: [entryPoint], outfile: outfile + '.js' })
      )
    );
    await Promise.all(ctxs.map(ctx => ctx.watch()));
    console.log('[saiji] watch モード起動中...');
  } else {
    await Promise.all(
      entryPoints.map(({ in: entryPoint, out: outfile }) =>
        esbuild.build({ ...common, format: 'iife', entryPoints: [entryPoint], outfile: outfile + '.js' })
      )
    );
    console.log('[saiji] ビルド完了 →', prod ? '本番' : '開発');
  }
}

build().catch(e => { console.error(e); process.exit(1); });
