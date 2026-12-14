import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const FULL_SHA = /^[0-9a-f]{40}$/i;

/**
 * Return every remote Action reference in a workflow that is not pinned to a
 * full 40-character commit SHA. Local actions (./path) and Docker actions
 * (docker://image) are intentionally allowed: they are not resolved by tag.
 */
export function findUnpinnedActions(yaml) {
  const findings = [];
  for (const [index, line] of yaml.split(/\r?\n/).entries()) {
    const match = /^\s*(?:-\s+)?uses:\s*(\S+)/.exec(line);
    if (!match) continue;
    const ref = match[1].replace(/^['"]|['"]$/g, '');
    if (ref.startsWith('./') || ref.startsWith('docker://')) continue;

    const at = ref.lastIndexOf('@');
    if (at <= 0) {
      findings.push({ line: index + 1, ref, reason: 'missing @ref' });
      continue;
    }
    const commit = ref.slice(at + 1);
    if (!FULL_SHA.test(commit)) {
      findings.push({ line: index + 1, ref, reason: 'ref is not a full commit SHA' });
    }
  }
  return findings;
}

async function main() {
  const directory = '.github/workflows';
  let files;
  try {
    files = (await readdir(directory)).filter(file => /\.ya?ml$/i.test(file)).sort();
  } catch (error) {
    console.error(`[saiji] cannot read ${directory}: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
  if (!files.length) {
    console.error(`[saiji] no workflow files in ${directory}`);
    process.exit(1);
  }

  let failed = false;
  for (const file of files) {
    const path = join(directory, file);
    const findings = findUnpinnedActions(await readFile(path, 'utf8'));
    for (const finding of findings) {
      failed = true;
      console.error(`${path}:${finding.line}: ${finding.ref} (${finding.reason})`);
    }
  }
  if (failed) {
    console.error('[saiji] pin every remote Actions reference to a full commit SHA');
    process.exit(1);
  }
  console.log(`[saiji] ${files.length} workflow file(s) use only SHA-pinned or local actions`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
