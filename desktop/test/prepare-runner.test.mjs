// The runner, with a fake child: what it does with a good child, a failing one, and one that dies.
import assert from 'node:assert/strict';
import test from 'node:test';
import { runPrepareImage } from '../main/prepare-runner.mjs';

function fakeFork(script) {
  const forks = [];
  const fork = (job) => {
    const listeners = { message: [], exit: [], error: [] };
    const child = {
      job,
      on(event, handler) {
        listeners[event]?.push(handler);
      },
      once(event, handler) {
        listeners[event]?.push(handler);
      },
      kill() {},
      emit(event, value) {
        for (const handler of listeners[event] ?? []) handler(value);
      },
    };
    forks.push(child);
    setImmediate(() => script(child, forks.length));
    return child;
  };
  return { fork, forks };
}

const job = { archive: '/a', image: '/b', expandedBytes: 10 };

test('a child that prepares the image reports the four states and settles', async () => {
  const states = [];
  const progress = [];
  const { fork, forks } = fakeFork((child) => {
    child.emit('message', { type: 'state', state: 'queued' });
    child.emit('message', { type: 'state', state: 'preparing' });
    child.emit('message', { type: 'progress', expanded: 5, of: 10 });
    child.emit('message', { type: 'state', state: 'prepared' });
    child.emit('message', { type: 'done', expanded: 10 });
  });
  await runPrepareImage({
    fork,
    job,
    onState: (s) => states.push(s),
    onProgress: (p) => progress.push(p),
  });
  assert.deepEqual(states, ['queued', 'preparing', 'prepared']);
  assert.deepEqual(progress, [{ expanded: 5, of: 10 }]);
  assert.equal(forks.length, 1);
});

test('a child that fails on the bytes is not retried', async () => {
  const { fork, forks } = fakeFork((child) => {
    child.emit('message', {
      type: 'failed',
      message: 'The Windows computer image is too large.',
      retryable: false,
    });
  });
  await assert.rejects(runPrepareImage({ fork, job }), /too large/);
  assert.equal(
    forks.length,
    1,
    'a size failure was retried, and it downloads the same bytes again',
  );
});

test('a child that dies without answering is retried once, then reported', async () => {
  const { fork, forks } = fakeFork((child) => child.emit('exit', 1));
  await assert.rejects(runPrepareImage({ fork, job }), /stopped without answering/);
  assert.equal(forks.length, 2, 'a dead child was either not retried or retried more than once');
});

test('a first child that dies and a second that works is a success', async () => {
  const { fork, forks } = fakeFork((child, attempt) => {
    if (attempt === 1) return child.emit('exit', 0);
    child.emit('message', { type: 'state', state: 'prepared' });
    child.emit('message', { type: 'done', expanded: 10 });
  });
  await runPrepareImage({ fork, job });
  assert.equal(forks.length, 2);
});

test('a fork that throws is a transport failure and settles rather than hanging', async () => {
  let calls = 0;
  const fork = () => {
    calls += 1;
    throw new Error('no utilityProcess here');
  };
  await assert.rejects(runPrepareImage({ fork, job }), /could not be started/);
  assert.equal(calls, 2);
});

test('a child that answers nothing and never exits still settles when it errors', async () => {
  const { fork } = fakeFork((child) => child.emit('error', new Error('spawn failed')));
  await assert.rejects(runPrepareImage({ fork, job }), /spawn failed/);
});

test('a child that dies says what it printed, not only its exit code', async () => {
  const { fork } = fakeFork((child) => {
    child.said = () => "Cannot find module '/x/engine/desktop/runtime/prepare-image-core.mjs'";
    child.emit('exit', 1);
  });
  await assert.rejects(
    runPrepareImage({ fork, job, attempts: 1 }),
    /Cannot find module '\/x\/engine\/desktop\/runtime\/prepare-image-core\.mjs'/,
  );
});

test('a child that died silently still names the step it died in', async () => {
  const { fork } = fakeFork((child) => {
    child.said = () => '';
    child.emit('exit', 1);
  });
  await assert.rejects(
    runPrepareImage({ fork, job, attempts: 1 }),
    /stopped without answering \(exit 1\)/,
  );
});
