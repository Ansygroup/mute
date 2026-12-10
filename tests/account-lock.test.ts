import assert from 'node:assert/strict';
import test from 'node:test';

import { BrowserActionError, type BrowserAction, type Computer } from '../src/ports/computer.ts';
import { createAccountSessions, withAccountLock } from '../src/server/account-sessions.ts';

const fakeComputer = (options: { failOpen?: boolean } = {}) => {
  const acted: string[] = [];
  const computer = {
    act: async (threadId: string, input: BrowserAction) => {
      acted.push(`${threadId}:${input.action}`);
      if (options.failOpen) throw new Error('the browser could not start');
      return { text: '', url: input.url ?? '' };
    },
    close: async () => {},
    clear: async () => {},
    discard: async () => {},
    dispose: async () => {},
  } as unknown as Computer;
  return { computer, acted };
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

test('a session that opens without declaring an account is logged as unlocked', async () => {
  const sessions = createAccountSessions();
  const { computer, acted } = fakeComputer();
  const locked = withAccountLock(computer, sessions);

  await locked.act('thread-a', open());
  assert.deepEqual(acted, ['thread-a:open']);
  assert.deepEqual(
    sessions.log().map((entry) => [entry.action, entry.agent]),
    [['unlocked', 'browser:thread-a']],
  );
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
