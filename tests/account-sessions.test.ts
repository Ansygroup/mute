import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { createAccountSessions } from '../src/server/account-sessions.ts';

const fixture = JSON.parse(
  readFileSync(new URL('./fixtures/account-sessions.json', import.meta.url), 'utf8'),
) as { account: string; agents: string[]; secondAgentDelayMinutes: number };

test('a second agent is refused while another session is live, and told who holds it', async () => {
  const sessions = createAccountSessions();
  const [alpha, beta] = fixture.agents;
  const first = await sessions.acquire(fixture.account, alpha);
  assert.equal(first.ok, true);

  const second = await sessions.acquire(fixture.account, beta);
  assert.equal(second.ok, false);
  if (second.ok) return;
  assert.match(second.reason, new RegExp(alpha));
  assert.equal(second.holder.agent, alpha);
  assert.equal(sessions.size(), 1, 'a refusal must not create a second session');
});

test('the same agent asking again reuses its session instead of signing in a second time', async () => {
  const sessions = createAccountSessions();
  const [alpha] = fixture.agents;
  const first = await sessions.acquire(fixture.account, alpha);
  const again = await sessions.acquire(fixture.account, alpha);
  assert.equal(first.ok && again.ok, true);
  if (!first.ok || !again.ok) return;
  assert.equal(again.lease.reused, true);
  assert.equal(again.lease.since, first.lease.since);
  assert.deepEqual(
    sessions.log().map((entry) => entry.action),
    ['acquired', 'reused'],
  );
});

test('a waiting agent takes the session as soon as it is released', async () => {
  const sessions = createAccountSessions();
  const [alpha, beta] = fixture.agents;
  const first = await sessions.acquire(fixture.account, alpha);
  assert.equal(first.ok, true);
  if (!first.ok) return;

  const waiting = sessions.acquire(fixture.account, beta, { waitMs: 2_000 });
  setTimeout(() => first.lease.release(), 20);
  const second = await waiting;
  assert.equal(second.ok, true);
  if (!second.ok) return;
  assert.equal(second.lease.agent, beta);
  assert.equal(second.lease.reused, false);
});

test('release is the holder’s, and releasing twice does not free someone else’s session', async () => {
  const sessions = createAccountSessions();
  const [alpha, beta] = fixture.agents;
  const first = await sessions.acquire(fixture.account, alpha);
  assert.equal(first.ok, true);
  if (!first.ok) return;
  first.lease.release();
  const second = await sessions.acquire(fixture.account, beta);
  assert.equal(second.ok, true);
  if (!second.ok) return;

  first.lease.release();
  assert.equal(sessions.held(fixture.account)?.agent, beta);
});

test('every acquisition and release is logged with the account and the agent', async () => {
  const sessions = createAccountSessions();
  const [alpha] = fixture.agents;
  const first = await sessions.acquire(fixture.account, alpha);
  assert.equal(first.ok, true);
  if (!first.ok) return;
  first.lease.release();

  const log = sessions.log();
  assert.deepEqual(
    log.map((entry) => [entry.action, entry.account, entry.agent]),
    [
      ['acquired', fixture.account, alpha],
      ['released', fixture.account, alpha],
    ],
  );
});

test('the incident shape: the second agent six minutes later is refused, not signed in fresh', async () => {
  const sessions = createAccountSessions();
  const [alpha, beta] = fixture.agents;
  const first = await sessions.acquire(fixture.account, alpha);
  assert.equal(first.ok, true);

  const second = await sessions.acquire(fixture.account, beta);
  assert.equal(second.ok, false);
  if (second.ok) return;
  assert.match(second.reason, /in use by agent-alpha/);
  assert.equal(sessions.log().filter((entry) => entry.action === 'acquired').length, 1);
});

test('an aborted wait releases nothing and grants nothing', async () => {
  const sessions = createAccountSessions();
  const [alpha, beta] = fixture.agents;
  const first = await sessions.acquire(fixture.account, alpha);
  assert.equal(first.ok, true);

  await assert.rejects(
    sessions.acquire(fixture.account, beta, { waitMs: 60_000, signal: AbortSignal.timeout(30) }),
  );
  assert.equal(sessions.held(fixture.account)?.agent, alpha);
  assert.equal(sessions.size(), 1);
});
