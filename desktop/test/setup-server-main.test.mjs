import assert from 'node:assert/strict';
import test from 'node:test';

import { setupDocumentUrl, startSetupServer } from '../main/setup-server-main.mjs';

/*
 * The wait for the child is the one part of this that can hang the app: a window whose document
 * never arrives is a window nobody sees. So every path out of the wait is asserted here - a port, a
 * refusal, a child that never answers, and a fork that throws - and each one settles.
 */
function fakeChild() {
  const listeners = [];
  return {
    killed: false,
    on(event, listener) {
      if (event === 'message') listeners.push(listener);
    },
    kill() {
      this.killed = true;
    },
    say(message) {
      for (const listener of listeners) listener({ data: message });
    },
  };
}

test('the child answers with a port and the document address is built from it', async () => {
  const child = fakeChild();
  const started = startSetupServer({
    fork: () => {
      queueMicrotask(() => child.say({ type: 'listening', port: 51234 }));
      return child;
    },
    root: '/tmp/somewhere',
    nonce: 'abc123',
  });
  const server = await started;
  assert.equal(server.origin, 'http://127.0.0.1:51234');
  assert.equal(
    setupDocumentUrl({ ...server, search: '?firstSetup=true' }),
    'http://127.0.0.1:51234/abc123/index.html?firstSetup=true',
  );
});

test('a child that refuses is reported, and is not left running', async () => {
  const child = fakeChild();
  await assert.rejects(
    startSetupServer({
      fork: () => {
        queueMicrotask(() => child.say({ type: 'failed', message: 'no root' }));
        return child;
      },
      root: '/tmp/somewhere',
      nonce: 'abc123',
    }),
    /The setup server failed: no root/,
  );
  assert.equal(child.killed, true);
});

test('a child that never answers is bounded, and says so', async () => {
  const child = fakeChild();
  await assert.rejects(
    startSetupServer({ fork: () => child, root: '/tmp/somewhere', nonce: 'abc123', timeoutMs: 5 }),
    /did not answer within 5ms/,
  );
  assert.equal(child.killed, true);
});

test('a fork that throws is reported rather than left as a pending promise', async () => {
  await assert.rejects(
    startSetupServer({
      fork: () => {
        throw new Error('no such module');
      },
      root: '/tmp/somewhere',
      nonce: 'abc123',
    }),
    /could not be started: no such module/,
  );
});
