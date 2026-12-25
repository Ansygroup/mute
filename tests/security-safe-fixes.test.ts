import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createTextRedactor, redactSecretText } from '../src/server/redaction.ts';
import { issueReceipt, receiptTerms, verifyReceipt } from '../src/server/receipt.ts';

test('the access key in a URL fragment is redacted', () => {
  assert.equal(
    redactSecretText('open http://127.0.0.1:3000/#access=synthetic-access-key now'),
    'open http://127.0.0.1:3000/#access=[redacted] now',
  );
});

test('rotating a secret for another of the same count re-compiles the redactor', () => {
  const secrets = ['first-synthetic-secret'];
  const redact = createTextRedactor(secrets);
  assert.equal(redact('value first-synthetic-secret end'), 'value [redacted] end');
  secrets[0] = 'second-synthetic-secret';
  assert.equal(redact('value second-synthetic-secret end'), 'value [redacted] end');
});

test('a malformed embedded public key is refused, not thrown', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mute-receipt-'));
  try {
    const written = issueReceipt({
      dir,
      action: 'NOD_browser',
      args: { url: 'https://example.com/pay' },
      basis: { kind: 'message', messageId: 'wamid.1', quote: 'synthetic basis' },
      target: 'https://example.com/pay',
      terms: receiptTerms({ terms: [{ label: 'total', minor: 100, currency: 'EGP' }] }),
      evidence: { status: 200, captured_at: new Date().toISOString() },
    });
    const document = structuredClone(written.file) as {
      signature: { public_key: string };
    };
    document.signature.public_key = 'not-a-key';
    const result = verifyReceipt(document);
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.field, 'signature.public_key');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
