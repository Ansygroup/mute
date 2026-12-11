import assert from 'node:assert/strict';
import { test } from 'node:test';

import { createFeedbackDelivery } from '../src/server/feedback-delivery.ts';

test('a bug report never leaves the machine, even when an intake address is set', async () => {
  const saved = { ...process.env };
  process.env.NOD_FEEDBACK_URL = 'https://feedback.example.test/intake';
  process.env.NOD_FEEDBACK_ENABLED = 'true';
  process.env.NOD_FEEDBACK_TOKEN = 'synthetic-token';
  process.env.NOD_FEEDBACK_RECEIPT_URL_PREFIX = 'https://issues.example.test/nod/';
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
      'NOD_FEEDBACK_URL',
      'NOD_FEEDBACK_ENABLED',
      'NOD_FEEDBACK_TOKEN',
      'NOD_FEEDBACK_RECEIPT_URL_PREFIX',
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
  assert.doesNotMatch(source, /NOD_FEEDBACK_URL|process\.env/);
  assert.match(source, /enabled: false/);
});
