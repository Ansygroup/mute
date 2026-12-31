import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  amendReceipt,
  createReceipts,
  issueReceipt,
  moneyText,
  redact,
  receiptTerms,
  verifyReceipt,
  type ReceiptFile,
} from '../src/server/receipt.ts';

const basis = { kind: 'message' as const, messageId: 'wamid.1', quote: 'ابعت الإيجار ده' };

async function issued() {
  const dir = await mkdtemp(join(tmpdir(), 'mute-receipt-'));
  const written = issueReceipt({
    dir,
    action: 'NOD_browser',
    args: {
      url: 'https://example.com/pay',
      headers: { authorization: 'Bearer sk_live_abcdefghijklmnop' },
      body: { to: 'landlord@example.com', card: '4242 4242 4242 4242', amount: '4800 EGP' },
    },
    basis,
    target: 'https://example.com/pay',
    terms: receiptTerms({ terms: [{ label: 'total', minor: 480000, currency: 'EGP' }] }),
    evidence: { status: 200, confirmation: 'AB-123', captured_at: new Date().toISOString() },
  });
  const publicKey = await readFile(join(dir, 'signing.pub.pem'), 'utf8');
  return { dir, written, publicKey, document: written.file as ReceiptFile };
}

test('a receipt verifies offline with the installation public key', async () => {
  const { dir, written, publicKey } = await issued();
  const result = verifyReceipt(written.file, { publicKey });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.trusted, true);
    assert.equal(result.receipt.action.name, 'NOD_browser');
    assert.equal(result.receipt.authorization.kind, 'message');
  }
  await rm(dir, { recursive: true, force: true });
});

test('a tampered term names the terms field, not the signature', async () => {
  const { dir, document, publicKey } = await issued();
  const tampered = structuredClone(document);
  tampered.receipt.action.terms = {
    none: false,
    items: [{ kind: 'money', label: 'total', amount: { minor: 0, currency: 'EGP' } }],
  };
  const result = verifyReceipt(tampered, { publicKey });
  assert.deepEqual(result.ok ? {} : { field: result.field }, { field: 'receipt.action.terms' });
  await rm(dir, { recursive: true, force: true });
});

test('a swapped target and a swapped recipient are each named', async () => {
  const { dir, document, publicKey } = await issued();
  const target = structuredClone(document);
  target.receipt.action.target = { kind: 'action-target', value: 'https://evil.example.com' };
  assert.equal(verifyReceipt(target, { publicKey }).ok, false);
  assert.equal(
    (verifyReceipt(target, { publicKey }) as { field: string }).field,
    'receipt.action.target',
  );
  const submitted = structuredClone(document);
  (submitted.receipt.submitted.body as Record<string, unknown>).to = 'someone-else@example.com';
  assert.equal(
    (verifyReceipt(submitted, { publicKey }) as { field: string }).field,
    'receipt.submitted',
  );
  await rm(dir, { recursive: true, force: true });
});

test('a receipt signed by another installation is refused by key id', async () => {
  const { dir, document } = await issued();
  const other = await mkdtemp(join(tmpdir(), 'mute-receipt-other-'));
  const otherKey = issueReceipt({
    dir: other,
    action: 'NOD_browser',
    args: { url: 'https://example.com' },
    basis,
    target: 'https://example.com',
    evidence: { status: 200, captured_at: new Date().toISOString() },
  });
  const trustedKey = await readFile(join(other, 'signing.pub.pem'), 'utf8');
  const result = verifyReceipt(document, { publicKey: trustedKey });
  assert.equal(result.ok, false);
  assert.equal((result as { field: string }).field, 'signature.key_id');
  assert.equal(verifyReceipt(otherKey.file, { publicKey: trustedKey }).ok, true);
  await rm(dir, { recursive: true, force: true });
  await rm(other, { recursive: true, force: true });
});

test('a card number never reaches the file, and the redaction is visible', async () => {
  const { dir, written } = await issued();
  const text = await readFile(written.path, 'utf8');
  // Not on the whole file: it carries `field_digests` and a signature, and those are hex. The digest
  // of `receipt.issued_at` is random per receipt because the timestamp has millisecond resolution,
  // and it contains "4242" by chance in about one receipt in five hundred - which made this case
  // report a leak that was not there, on a tree where the card had been redacted. The card is
  // asserted where it would actually appear, and the whole file is checked for the one string
  // random hex cannot produce.
  assert.equal(JSON.stringify(written.file.receipt.submitted).includes('4242'), false);
  assert.equal(text.includes('sk_live_'), false);
  assert.equal(text.includes('[redacted: card number]'), true);
  assert.equal(written.file.receipt.redactions.length >= 2, true);
  await rm(dir, { recursive: true, force: true });
});

test('a secret under an unexpected key is still removed', async () => {
  const { value, redactions } = redact({
    note: 'my card is 4111 1111 1111 1111 and the code is 123',
    reference: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop',
  });
  const text = JSON.stringify(value);
  assert.equal(text.includes('4111'), false);
  assert.equal(text.includes('eyJhbGciOiJIUzI1NiJ9'), false);
  assert.equal(redactions.length, 2);
});

test('a missing evidence block is named instead of passing', async () => {
  const { dir, document, publicKey } = await issued();
  const broken = JSON.parse(JSON.stringify(document));
  delete broken.receipt.evidence;
  const result = verifyReceipt(broken, { publicKey });
  assert.equal(result.ok, false);
  assert.equal((result as { field: string }).field, 'receipt.evidence');
  await rm(dir, { recursive: true, force: true });
});

async function amended() {
  const dir = await mkdtemp(join(tmpdir(), 'mute-receipt-stale-'));
  const written = issueReceipt({
    dir,
    action: 'NOD_browser',
    args: {
      url: 'https://example.com/order',
      terms: [{ label: 'total', minor: 480000, currency: 'EGP' }],
      deadlines: [{ name: 'cancellation', at: '2026-12-20T18:00:00Z' }],
    },
    basis,
    target: 'https://example.com/order',
    terms: receiptTerms({
      terms: [{ label: 'total', minor: 480000, currency: 'EGP' }],
      deadlines: [{ name: 'cancellation', at: '2026-12-20T18:00:00Z' }],
    }),
    evidence: { status: 200, captured_at: new Date().toISOString() },
  });
  const publicKey = await readFile(join(dir, 'signing.pub.pem'), 'utf8');
  return { dir, written, publicKey };
}

test('a receipt with no deadline and no amendment is live', async () => {
  const { dir, written, publicKey } = await amended();
  const fresh = issueReceipt({
    dir,
    action: 'NOD_browser',
    args: { url: 'https://example.com' },
    basis,
    target: 'https://example.com',
    evidence: { status: 200, captured_at: new Date().toISOString() },
  });
  const result = verifyReceipt(fresh.file, { publicKey });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.status, 'live');
    assert.deepEqual(result.changes, []);
  }
  assert.equal(verifyReceipt(written.file, { publicKey }).ok, true);
  await rm(dir, { recursive: true, force: true });
});

test('a passed cancellation window marks the receipt stale by itself', async () => {
  const { dir, written, publicKey } = await amended();
  const result = verifyReceipt(written.file, { publicKey });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.status, 'stale');
    assert.deepEqual(
      result.changes.map((change) => [change.kind, change.field, change.was]),
      [
        [
          'deadline-passed',
          'receipt.action.terms.deadlines.cancellation',
          '2026-12-20T18:00:00.000Z',
        ],
      ],
    );
  }
  await rm(dir, { recursive: true, force: true });
});

test('an amendment records what changed, when it was noticed, and stays verifiable', async () => {
  const { dir, written, publicKey } = await amended();
  const amendedOnce = amendReceipt({
    path: written.path,
    keyDir: dir,
    changes: [
      {
        field: 'receipt.action.terms',
        was: '4800 EGP',
        now: '5200 EGP',
        source: 're-read the order page',
      },
    ],
    now: new Date('2026-12-22T19:00:00.000Z'),
  });
  const result = verifyReceipt(JSON.parse(await readFile(written.path, 'utf8')), { publicKey });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.status, 'stale');
    const change = result.changes.find((item) => item.kind === 'term-changed');
    assert.deepEqual(change, {
      kind: 'term-changed',
      field: 'receipt.action.terms',
      was: '4800 EGP',
      now: '5200 EGP',
      observed_at: '2026-12-22T19:00:00.000Z',
      source: 're-read the order page',
    });
  }
  assert.equal(amendedOnce.changes.filter((item) => item.kind === 'term-changed').length, 1);
  await rm(dir, { recursive: true, force: true });
});

test('an edited amendment fails at its own signature', async () => {
  const { dir, written, publicKey } = await amended();
  amendReceipt({
    path: written.path,
    keyDir: dir,
    changes: [{ field: 'receipt.action.terms', was: '4800 EGP', now: '5200 EGP' }],
  });
  const document = JSON.parse(await readFile(written.path, 'utf8'));
  document.amendments[0].changes[0].now = '999 EGP';
  const result = verifyReceipt(document, { publicKey });
  assert.equal(result.ok, false);
  assert.equal((result as { field: string }).field, 'amendments[0].signature');
  await rm(dir, { recursive: true, force: true });
});

test('a removed amendment breaks the trail', async () => {
  const { dir, written, publicKey } = await amended();
  for (const now of ['5200 EGP', '5300 EGP'])
    amendReceipt({
      path: written.path,
      keyDir: dir,
      changes: [{ field: 'receipt.action.terms', was: '4800 EGP', now }],
    });
  const document = JSON.parse(await readFile(written.path, 'utf8'));
  document.amendments.splice(0, 1);
  const result = verifyReceipt(document, { publicKey });
  assert.equal(result.ok, false);
  assert.equal((result as { field: string }).field, 'amendments[0].previous');
  await rm(dir, { recursive: true, force: true });
});

test('a receipt that does not verify cannot be amended, and an amendment cannot carry a card', async () => {
  const { dir, written } = await amended();
  const document = JSON.parse(await readFile(written.path, 'utf8'));
  document.receipt.action.terms = {
    none: false,
    items: [{ kind: 'money', label: 'total', amount: { minor: 0, currency: 'EGP' } }],
  };
  await writeFile(written.path, JSON.stringify(document));
  assert.throws(
    () =>
      amendReceipt({
        path: written.path,
        keyDir: dir,
        changes: [{ field: 'receipt.action.terms', was: '4800', now: '5200' }],
      }),
    /does not verify/,
  );
  const clean = await amended();
  assert.throws(
    () =>
      amendReceipt({
        path: clean.written.path,
        keyDir: clean.dir,
        changes: [{ field: 'receipt.submitted.body.card', was: '4242 4242 4242 4242', now: 'x' }],
      }),
    /cannot hold a secret/,
  );
  await rm(dir, { recursive: true, force: true });
  await rm(clean.dir, { recursive: true, force: true });
});

test('a receipt that cannot be written is reported, never thrown', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mute-receipt-blocked-'));
  const file = join(dir, 'not-a-directory');
  await writeFile(file, 'x');
  const receipts = createReceipts(file);
  const outcome = receipts.record({
    action: 'NOD_browser',
    args: { url: 'https://example.com' },
    basis,
    target: 'https://example.com',
    evidence: { status: 200, captured_at: new Date().toISOString() },
  });
  assert.equal(outcome.ok, false);
  if (!outcome.ok) assert.equal(outcome.reason.length > 0, true);
  await rm(dir, { recursive: true, force: true });
});

test('terms say none rather than leaving a blank', () => {
  assert.deepEqual(receiptTerms({ url: 'https://example.com' }), {
    none: true,
    why: 'This action carried no price, quantity or deadline Mute could record as a number.',
  });
});

test('terms are typed, and prose is not turned into a number', () => {
  assert.deepEqual(
    receiptTerms({
      terms: [
        { label: 'total', minor: 480000, currency: 'EGP' },
        { label: 'guests', value: 4, unit: 'people' },
      ],
    }),
    {
      none: false,
      items: [
        { kind: 'money', label: 'total', amount: { minor: 480000, currency: 'EGP' } },
        { kind: 'count', label: 'guests', value: 4, unit: 'people' },
      ],
    },
  );
  assert.equal(receiptTerms({ body: { total: '4800 EGP' } }).none, true);
  assert.equal(receiptTerms({ terms: [{ minor: 4800, currency: 'egp' }] }).none, true);
  assert.equal(receiptTerms({ terms: [{ minor: 48.5, currency: 'EGP' }] }).none, true);
  assert.equal(receiptTerms({ terms: [{ value: 4, unit: '' }] }).none, true);
  assert.equal(receiptTerms({ terms: [{ label: 'nothing else' }] }).none, true);
  assert.deepEqual(receiptTerms({ terms: [{ minor: 900, currency: 'JPY' }] }), {
    none: false,
    items: [{ kind: 'money', label: 'total', amount: { minor: 900, currency: 'JPY' } }],
  });
  assert.equal(moneyText({ minor: 480000, currency: 'EGP' }), '4,800.00 EGP');
  assert.equal(moneyText({ minor: 4800, currency: 'JPY' }), '4,800 JPY');
});

test('a deadline is a known kind and an instant, normalised', () => {
  assert.deepEqual(
    receiptTerms({ deadlines: [{ name: 'delivery', at: '2026-12-24T09:00:00+02:00' }] }),
    { none: false, items: [], deadlines: [{ name: 'delivery', at: '2026-12-24T07:00:00.000Z' }] },
  );
  assert.equal(
    receiptTerms({ deadlines: [{ name: 'sometime', at: '2026-12-24T09:00:00Z' }] }).none,
    true,
  );
  assert.equal(receiptTerms({ deadlines: [{ name: 'delivery', at: 'next tuesday' }] }).none, true);
});

test('a receipt file on disk verifies from its bytes', async () => {
  const { dir, written, publicKey } = await issued();
  const fromDisk = JSON.parse(await readFile(written.path, 'utf8'));
  assert.equal(verifyReceipt(fromDisk, { publicKey }).ok, true);
  const tampered = { ...fromDisk, receipt: { ...fromDisk.receipt, id: 'rcpt-forged' } };
  await writeFile(join(dir, 'tampered.json'), JSON.stringify(tampered));
  assert.equal(verifyReceipt(tampered, { publicKey }).ok, false);
  await rm(dir, { recursive: true, force: true });
});
