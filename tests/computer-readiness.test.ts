import assert from 'node:assert/strict';
import test from 'node:test';
import { createComputerReadiness } from '../src/server/computer-readiness.ts';

const sentence =
  'Your private computer is still arriving: 2.2 GB of 2.8 GB left. I have kept your request and it will run as soon as it lands.';

test('with nothing heard yet a request waits, which is the hang this state exists to remove', async () => {
  const computer = createComputerReadiness();
  const settled = await Promise.race([
    computer.ready().then(
      () => 'resolved',
      () => 'rejected',
    ),
    new Promise((resolve) => setTimeout(() => resolve('waiting'), 50)),
  ]);
  assert.equal(settled, 'waiting');
  assert.equal(computer.available(), false);
  assert.equal(computer.state(), undefined);
});

test('a computer that is still arriving answers with the sentence instead of waiting', async () => {
  const computer = createComputerReadiness();
  computer.update({ pending: { message: sentence } });
  await assert.rejects(computer.ready(), (error: Error & { code?: string }) => {
    assert.equal(error.message, sentence);
    assert.equal(error.code, 'NOD_COMPUTER_PENDING');
    return true;
  });
  assert.equal(computer.available(), false);
  assert.deepEqual(computer.state(), { pending: { message: sentence } });
});

test('a request that arrived before the download started runs when the computer lands', async () => {
  const computer = createComputerReadiness();
  let ran = false;
  const queued = computer.ready().then(() => {
    ran = true;
  });
  computer.update({ pending: { message: sentence } });
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.equal(ran, false, 'the queue is not drained by a download starting');
  computer.update({ ready: true });
  await queued;
  assert.equal(ran, true);
  assert.equal(computer.available(), true);
});

test('a request that arrives during the download is answered, then the next one runs', async () => {
  const computer = createComputerReadiness();
  computer.update({ pending: { message: sentence } });
  await assert.rejects(computer.ready(), { message: sentence });
  computer.update({ ready: true });
  await computer.ready();
});

test('a failure still outranks a download, so a broken computer is not reported as arriving', async () => {
  const computer = createComputerReadiness();
  computer.update({ pending: { message: sentence } });
  computer.update({ error: { code: 'NOD_CONTAINER_STOPPED', message: 'The workspace stopped.' } });
  await assert.rejects(computer.ready(), (error: Error & { code?: string }) => {
    assert.equal(error.code, 'NOD_CONTAINER_STOPPED');
    return true;
  });
});
