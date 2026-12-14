import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assertConfirmedTarget, cdpEndpoint } from '../tools/browser-session.mjs';

test('refuses to attach unless a dedicated browser is confirmed', () => {
  assert.throws(() => assertConfirmedTarget({}), /SAIJI_CDP_CONFIRM=1/);
  assert.throws(() => assertConfirmedTarget({ SAIJI_CDP_CONFIRM: 'true' }), /SAIJI_CDP_CONFIRM=1/);
  assert.doesNotThrow(() => assertConfirmedTarget({ SAIJI_CDP_CONFIRM: '1' }));
});

test('allows an explicit CDP endpoint override', () => {
  assert.equal(cdpEndpoint({}), 'http://127.0.0.1:9227');
  assert.equal(cdpEndpoint({ SAIJI_CDP_ENDPOINT: 'http://127.0.0.1:9333' }), 'http://127.0.0.1:9333');
  assert.equal(cdpEndpoint({ SAIJI_CDP_ENDPOINT: '   ' }), 'http://127.0.0.1:9227');
});
