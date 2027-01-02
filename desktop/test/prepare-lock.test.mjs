// One first run at a time: the lock, with a fake clock and a fake process table.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPrepareLock, lockVerdict, parseLock } from '../runtime/prepare-lock.mjs';

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'prepare-lock-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { path: join(root, 'prepare.lock') };
}

test('the first launch takes the lock and writes who holds it', async (t) => {
  const { path } = await fixture(t);
  const lock = createPrepareLock({ path, pid: 4242, now: () => 1_700_000_000_000 });
  const taken = await lock.acquire();
  assert.equal(taken.acquired, true);
  assert.deepEqual(parseLock(await readFile(path, 'utf8')), {
    pid: 4242,
    startedAt: 1_700_000_000_000,
  });
  assert.equal(lockVerdict({ holder: await lock.read(), isAlive: () => true }), 'held');
});

test('a second launch waits while the holder is alive, and takes over when it is gone', async (t) => {
  const { path } = await fixture(t);
  await writeFile(path, JSON.stringify({ pid: 999, startedAt: 1 }));
  const waiting = createPrepareLock({ path, pid: 1000, isAlive: () => true });
  const blocked = await waiting.acquire();
  assert.equal(blocked.acquired, false, 'a live holder was ignored and the work started twice');
  assert.equal(blocked.holder.pid, 999);

  const afterDeath = createPrepareLock({ path, pid: 1000, isAlive: () => false });
  const taken = await afterDeath.acquire();
  assert.equal(taken.acquired, true, 'a dead holder blocked the next launch forever');
  assert.equal((await afterDeath.read()).pid, 1000);
});

test('a lock nobody can read is stale rather than blocking', async (t) => {
  const { path } = await fixture(t);
  await writeFile(path, '{ this is not json');
  assert.equal(await createPrepareLock({ path }).read(), null);
  const taken = await createPrepareLock({ path, pid: 7 }).acquire();
  assert.equal(taken.acquired, true);
});

test('a missing lock file is free, and releasing removes it', async (t) => {
  const { path } = await fixture(t);
  const lock = createPrepareLock({ path, pid: 5 });
  assert.equal(await lock.read(), null);
  await lock.acquire();
  await lock.release();
  await assert.rejects(readFile(path, 'utf8'), { code: 'ENOENT' });
});
