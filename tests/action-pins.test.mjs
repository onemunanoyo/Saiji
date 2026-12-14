import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findUnpinnedActions } from '../tools/check-action-pins.mjs';

const SHA = '11d5960a326750d5838078e36cf38b85af677262';

test('accepts full commit SHAs, including quoted values and inline comments', () => {
  const yaml = [
    'steps:',
    `  - uses: actions/checkout@${SHA} # v4`,
    `  - uses: "actions/setup-node@${SHA}"`,
    '  - name: local',
    '    uses: ./third_party/action',
    '  - uses: docker://alpine:3.20',
  ].join('\n');
  assert.deepEqual(findUnpinnedActions(yaml), []);
});

test('rejects mutable tags, short SHAs, and references without @', () => {
  const findings = findUnpinnedActions([
    'steps:',
    '  - uses: actions/checkout@v4',
    '  - uses: actions/setup-node@49933ea5 # short',
    '  - uses: softprops/action-gh-release',
  ].join('\n'));
  assert.deepEqual(findings, [
    { line: 2, ref: 'actions/checkout@v4', reason: 'ref is not a full commit SHA' },
    { line: 3, ref: 'actions/setup-node@49933ea5', reason: 'ref is not a full commit SHA' },
    { line: 4, ref: 'softprops/action-gh-release', reason: 'missing @ref' },
  ]);
});

test('ignores lines that are not uses entries', () => {
  const yaml = [
    'on:',
    '  push:',
    '    branches: [ main ]',
    'env:',
    '  USES: not-an-action',
    '# - uses: actions/checkout@v4 (commented out)',
  ].join('\n');
  assert.deepEqual(findUnpinnedActions(yaml), []);
});
