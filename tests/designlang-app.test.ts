import assert from 'node:assert/strict';
import test from 'node:test';
import { bundledApps } from '../src/server/app-catalog.ts';

// Design Language reaches the conversation as one bundled CLI app.
// These pin what a wrong edit would break quietly.
// The pinned version, the absence of a credential, and the read-only JSON contract.

const app = bundledApps.get('designlang');

test('the designlang app runs the pinned CLI with no credential', () => {
  assert.ok(app, 'the designlang app is missing from the catalog');
  assert.equal(app.kind, 'cli');
  assert.equal(app.command, 'designlang');
  assert.deepEqual(app.source, { npm: 'designlang@13.4.1' });
  assert.deepEqual(app.environment, {});
  assert.equal(app.auth, 'env');
});

test('the designlang contract is one read-only JSON run inside the timeout', () => {
  assert.ok(app && app.kind === 'cli', 'the designlang app is missing or is not a CLI app');
  assert.equal(app.contract.format, 'json');
  assert.equal(app.contract.credentials, 'none');
  assert.equal(app.contract.annotations.readOnlyHint, true);
  assert.ok(app.contract.timeoutSeconds <= 120, 'the contract timeout must fit the schema cap');
  assert.ok(app.contract.argv.includes('--json'), 'the contract must ask for machine output');
  assert.ok(app.contract.argv.includes('--system-chrome'), 'the contract must not need a download');
  const [target] = app.contract.argv;
  assert.match(target ?? '', /^https:\/\//, 'the contract must read a public page');
});
