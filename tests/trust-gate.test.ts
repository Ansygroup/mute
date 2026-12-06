import assert from 'node:assert/strict';
import test from 'node:test';
import { gated, gatedRegistry, TrustRefusal, type TrustCheck } from '../src/shared/trust-gate.ts';

interface Ctx {
  owner: string;
}
const ctx: Ctx = { owner: 'o1' };

test('a handler runs only after the check allows it', async () => {
  const calls: string[] = [];
  const check: TrustCheck<Ctx> = (_context, name) => {
    calls.push(`check:${name}`);
    return { allowed: true };
  };
  const run = gated(
    'send',
    async (_c: Ctx, text: string) => {
      calls.push('run');
      return text.toUpperCase();
    },
    check,
  );
  assert.equal(await run(ctx, 'hi'), 'HI');
  assert.deepEqual(calls, ['check:send', 'run']);
});

test('a refusal stops the handler and names the tool and the reason', async () => {
  let ran = false;
  const run = gated(
    'send',
    async () => {
      ran = true;
    },
    () => ({ allowed: false, reason: 'no approval' }),
  );
  await assert.rejects(run(ctx, undefined as never), (error: unknown) => {
    assert.ok(error instanceof TrustRefusal);
    assert.equal(error.toolName, 'send');
    assert.match(error.message, /no approval/);
    return true;
  });
  assert.equal(ran, false);
});

test('a check that throws is a refusal, not a pass', async () => {
  let ran = false;
  const run = gated(
    'pay',
    async () => {
      ran = true;
    },
    () => {
      throw new Error('boom');
    },
  );
  await assert.rejects(run(ctx, undefined as never), TrustRefusal);
  assert.equal(ran, false);
});

test('a check that rejects is a refusal too', async () => {
  const run = gated(
    'pay',
    async () => 1,
    () => Promise.reject(new Error('down')),
  );
  await assert.rejects(run(ctx, undefined as never), TrustRefusal);
});

test('every tool in a registry goes through the same check', async () => {
  const seen: string[] = [];
  const registry = gatedRegistry<Ctx>(
    { read: async () => 'r', send: async () => 's' },
    (_context, name) => {
      seen.push(name);
      return name === 'send' ? { allowed: false, reason: 'held' } : { allowed: true };
    },
  );
  assert.equal(await registry['read']?.(ctx, undefined as never), 'r');
  await assert.rejects(
    registry['send']?.(ctx, undefined as never) as Promise<unknown>,
    TrustRefusal,
  );
  assert.deepEqual(seen, ['read', 'send']);
});
