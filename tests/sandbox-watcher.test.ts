import assert from 'node:assert/strict';
import test from 'node:test';
import { sandboxVerdict } from '../scripts/agents/sandbox-verdict.mjs';

test('a clean sandbox sample passes', () => {
  assert.equal(sandboxVerdict({ tokenFiles: [], leftoverServers: [], newPorts: [] }, []), 'pass');
});

test('a secret in a runtime file fails the sandbox sample', () => {
  assert.equal(sandboxVerdict({ tokenFiles: ['/tmp/x.env'] }, []), 'fail');
});

test('a server left behind fails the sandbox sample', () => {
  assert.equal(sandboxVerdict({ leftoverServers: [4242] }, []), 'fail');
});

test('a port left open after the run fails the sandbox sample', () => {
  assert.equal(sandboxVerdict({ newPorts: [4310] }, []), 'fail');
});

test('a sample it could not take is blocked, not a pass', () => {
  assert.equal(sandboxVerdict({}, ['no listener table readable']), 'blocked');
});
