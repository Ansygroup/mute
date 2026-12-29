import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFeedbackDelivery } from '../src/server/feedback-delivery.ts';

test('a bug report never leaves the machine, even when an intake address is set', async () => {
  const saved = { ...process.env };
  process.env.MUTE_FEEDBACK_URL = 'https://feedback.example.test/intake';
  process.env.MUTE_FEEDBACK_ENABLED = 'true';
  process.env.MUTE_FEEDBACK_TOKEN = 'synthetic-token';
  process.env.MUTE_FEEDBACK_RECEIPT_URL_PREFIX = 'https://issues.example.test/mute/';
  try {
    const delivery = createFeedbackDelivery();
    assert.equal(delivery.configured, false);
    assert.equal(delivery.recipient, null);
    const envelope = {
      submissionId: 'synthetic-submission',
      payloadHash: 'synthetic-hash',
    } as unknown as Parameters<typeof delivery.submit>[0];
    const sent = await delivery.submit(envelope);
    assert.equal(sent.status, 'rejected');
    assert.equal(
      (await delivery.status('synthetic-submission', 'synthetic-hash')).status,
      'rejected',
    );
  } finally {
    for (const key of [
      'MUTE_FEEDBACK_URL',
      'MUTE_FEEDBACK_ENABLED',
      'MUTE_FEEDBACK_TOKEN',
      'MUTE_FEEDBACK_RECEIPT_URL_PREFIX',
    ]) {
      if (key in saved) process.env[key] = saved[key];
      else delete process.env[key];
    }
  }
});

test('the delivery does not read the intake address at all', async () => {
  const source = await import('node:fs/promises').then((fs) =>
    fs.readFile(new URL('../src/server/feedback-delivery.ts', import.meta.url), 'utf8'),
  );
  assert.doesNotMatch(source, /MUTE_FEEDBACK_URL|process\.env/);
  assert.doesNotMatch(source, /providers\/|fetch\s*\(|https?:\/\//);
  assert.match(source, /configured: false/);
});

test('options handed to the factory cannot switch sending on', async () => {
  const factory = createFeedbackDelivery as unknown as (
    options: Record<string, unknown>,
  ) => ReturnType<typeof createFeedbackDelivery>;
  const delivery = factory({
    enabled: true,
    url: 'https://feedback.example.test/intake',
    recipient: 'someone@example.test',
  });
  assert.equal(delivery.configured, false);
  assert.equal(delivery.recipient, null);
  assert.deepEqual(await delivery.submit({ submissionId: 'synthetic-2' } as never), {
    submissionId: 'synthetic-2',
    status: 'rejected',
  });
  assert.deepEqual(await delivery.status('synthetic-2', 'synthetic-hash'), {
    submissionId: 'synthetic-2',
    status: 'rejected',
  });
});

test('a malformed envelope is rejected, never thrown and never sent', async () => {
  const delivery = createFeedbackDelivery();
  for (const envelope of [null, undefined, {}, { submissionId: 42 }]) {
    assert.deepEqual(await delivery.submit(envelope as never), {
      submissionId: '',
      status: 'rejected',
    });
  }
  assert.deepEqual(await delivery.status(undefined as never, ''), {
    submissionId: '',
    status: 'rejected',
  });
});

test('the delivery cannot be reconfigured after creation', () => {
  const delivery = createFeedbackDelivery();
  assert.equal(Object.isFrozen(delivery), true);
  assert.throws(() => {
    (delivery as { configured: boolean }).configured = true;
  }, TypeError);
  assert.equal(delivery.configured, false);
});
