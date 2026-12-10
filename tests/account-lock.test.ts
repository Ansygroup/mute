import assert from 'node:assert/strict';
import test from 'node:test';

import { BrowserActionError, type BrowserAction, type Computer } from '../src/ports/computer.ts';
import { createAccountSessions, withAccountLock } from '../src/server/account-sessions.ts';

const fakeComputer = (options: { failOpen?: boolean; failInject?: boolean } = {}) => {
  const acted: string[] = [];
  const injected: string[] = [];
  const computer = {
    act: async (threadId: string, input: BrowserAction) => {
      acted.push(`${threadId}:${input.action}`);
      if (options.failOpen) throw new Error('the browser could not start');
      return { text: '', url: input.url ?? '' };
    },
    injectCredentials: async (input: { origin: string; username?: string }) => {
      injected.push(`${input.origin}|${input.username ?? ''}`);
      if (options.failInject) throw new Error('the sign-in did not finish');
    },
    close: async () => {},
    clear: async () => {},
    discard: async () => {},
    dispose: async () => {},
  } as unknown as Computer;
  return { computer, acted, injected };
};

const open = (accountKey?: string): BrowserAction => ({
  action: 'open',
  url: 'https://example.test/',
  accountKey,
});

test('a second session on the same account is refused, with the holder named', async () => {
  const sessions = createAccountSessions();
  const { computer } = fakeComputer();
  const locked = withAccountLock(computer, sessions);

  await locked.act('thread-a', open('vault:login-1'));
  const refusal = await locked.act('thread-b', open('vault:login-1')).catch((error) => error);

  assert.ok(refusal instanceof BrowserActionError);
  assert.equal(refusal.code, 'browser_account_in_use');
  assert.match(refusal.message, /browser:thread-a/);
  assert.equal(sessions.size(), 1, 'a refusal must not open a second session');
});

test('two accounts on one site do not collide, and one account from two threads does', async () => {
  const sessions = createAccountSessions();
  const { computer } = fakeComputer();
  const locked = withAccountLock(computer, sessions);

  await locked.act('thread-a', open('site:shop.test|ansy'));
  await locked.act('thread-b', open('site:shop.test|someone-else'));
  assert.equal(sessions.size(), 2);
  await assert.rejects(locked.act('thread-c', open('site:shop.test|ansy')));
});

test('the same account asking again in the same session reuses it', async () => {
  const sessions = createAccountSessions();
  const { computer } = fakeComputer();
  const locked = withAccountLock(computer, sessions);

  await locked.act('thread-a', open('vault:login-1'));
  await locked.act('thread-a', open('vault:login-1'));
  assert.deepEqual(
    sessions.log().map((entry) => entry.action),
    ['acquired', 'reused'],
  );
});

test('an injected login takes the account lease, and a second browser on it is refused', async () => {
  const sessions = createAccountSessions();
  const { computer, injected } = fakeComputer();
  const locked = withAccountLock(computer, sessions);

  await locked.injectCredentials({
    threadId: 'browser-a',
    origin: 'https://shop.test',
    username: 'Ansy',
  });
  assert.deepEqual(injected, ['https://shop.test|Ansy']);
  assert.equal(sessions.held('shop.test|ansy')?.agent, 'browser:browser-a');

  const refusal = await locked
    .injectCredentials({ threadId: 'browser-b', origin: 'https://shop.test', username: 'ansy' })
    .catch((error) => error);
  assert.ok(refusal instanceof BrowserActionError);
  assert.match(refusal.message, /browser:browser-a/);
});

test('two accounts on one site do not collide at injection', async () => {
  const sessions = createAccountSessions();
  const { computer } = fakeComputer();
  const locked = withAccountLock(computer, sessions);

  await locked.injectCredentials({
    threadId: 'browser-a',
    origin: 'https://shop.test',
    username: 'ansy',
  });
  await locked.injectCredentials({
    threadId: 'browser-b',
    origin: 'https://shop.test',
    username: 'someone-else',
  });
  assert.equal(sessions.size(), 2);
});

test('injecting the same account twice on one browser reuses it instead of waiting on itself', async () => {
  const sessions = createAccountSessions();
  const { computer } = fakeComputer();
  const locked = withAccountLock(computer, sessions, { waitMs: 60_000 });

  const started = Date.now();
  await locked.injectCredentials({
    threadId: 'browser-a',
    origin: 'https://shop.test',
    username: 'ansy',
  });
  await locked.injectCredentials({
    threadId: 'browser-a',
    origin: 'https://shop.test',
    username: 'ansy',
  });
  assert.ok(Date.now() - started < 1_000, 'a second injection must not wait out the deadline');
  assert.deepEqual(
    sessions.log().map((entry) => entry.action),
    ['acquired', 'reused'],
  );
});

test('a sign-in that throws partway leaves no lease and no account attached', async () => {
  const sessions = createAccountSessions();
  const { computer } = fakeComputer({ failInject: true });
  const locked = withAccountLock(computer, sessions);

  await assert.rejects(
    locked.injectCredentials({
      threadId: 'browser-a',
      origin: 'https://shop.test',
      username: 'ansy',
    }),
  );
  assert.equal(sessions.held('shop.test|ansy'), undefined);
  // The next browser can take the account, which proves nothing is still attached.
  const { computer: other } = fakeComputer();
  const second = withAccountLock(other, sessions);
  await second.injectCredentials({
    threadId: 'browser-b',
    origin: 'https://shop.test',
    username: 'ansy',
  });
  assert.equal(sessions.held('shop.test|ansy')?.agent, 'browser:browser-b');
});

test('closing a browser that injected an account releases it', async () => {
  const sessions = createAccountSessions();
  const { computer } = fakeComputer();
  const locked = withAccountLock(computer, sessions);

  await locked.injectCredentials({
    threadId: 'browser-a',
    origin: 'https://shop.test',
    username: 'ansy',
  });
  await locked.close('browser-a');
  assert.equal(sessions.held('shop.test|ansy'), undefined);
});

test('closing the session releases the account', async () => {
  const sessions = createAccountSessions();
  const { computer } = fakeComputer();
  const locked = withAccountLock(computer, sessions);

  await locked.act('thread-a', open('vault:login-1'));
  await locked.discard('thread-a');
  assert.equal(sessions.held('vault:login-1'), undefined);
  await locked.act('thread-b', open('vault:login-1'));
  assert.equal(sessions.held('vault:login-1')?.agent, 'browser:thread-b');
});

test('an open that fails releases the account', async () => {
  const sessions = createAccountSessions();
  const { computer } = fakeComputer({ failOpen: true });
  const locked = withAccountLock(computer, sessions);

  await assert.rejects(locked.act('thread-a', open('vault:login-1')));
  assert.equal(sessions.held('vault:login-1'), undefined);
});

test('dispose releases every account it held', async () => {
  const sessions = createAccountSessions();
  const { computer } = fakeComputer();
  const locked = withAccountLock(computer, sessions);

  await locked.act('thread-a', open('vault:login-1'));
  await locked.act('thread-b', open('vault:login-2'));
  await locked.dispose();
  assert.equal(sessions.size(), 0);
});
