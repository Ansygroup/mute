import assert from 'node:assert/strict';
import test from 'node:test';
import { egressBlockedReason, egressHostAllowed, egressPolicy } from '../src/shared/egress.ts';

test('no setting means no allowlist and nothing is blocked', () => {
  assert.equal(egressPolicy(undefined), undefined);
  assert.equal(egressPolicy(''), undefined);
  assert.equal(egressPolicy(' , , '), undefined);
  assert.equal(egressBlockedReason('https://example.com/page', undefined), undefined);
});

test('an allowlist is read from a comma separated list of host names', () => {
  assert.deepEqual(egressPolicy(' Example.COM , *.Foo.com. ,example.com'), {
    hosts: ['example.com', '*.foo.com'],
  });
});

test('an entry that is not a host name is refused', () => {
  for (const value of [
    'https://example.com',
    'example',
    'exa mple.com',
    '*.',
    'example..com',
    '-example.com',
  ])
    assert.throws(() => egressPolicy(value), /is not a host name/, value);
});

test('an exact entry allows only that host and a wildcard entry allows its subdomains', () => {
  const policy = egressPolicy('example.com,*.docs.example.org')!;
  assert.equal(egressHostAllowed('example.com', policy), true);
  assert.equal(egressHostAllowed('EXAMPLE.com', policy), true);
  assert.equal(egressHostAllowed('example.com.', policy), true);
  assert.equal(egressHostAllowed('www.example.com', policy), false);
  assert.equal(egressHostAllowed('a.docs.example.org', policy), true);
  assert.equal(egressHostAllowed('docs.example.org', policy), false);
  assert.equal(egressHostAllowed('evil-docs.example.org', policy), false);
});

test('a blocked destination gives a reason that names the host', () => {
  const policy = egressPolicy('example.com')!;
  assert.equal(egressBlockedReason('https://example.com/a?b=1', policy), undefined);
  assert.equal(
    egressBlockedReason('https://other.example.net/a', policy),
    'other.example.net is not on the egress allowlist.',
  );
  assert.equal(
    egressBlockedReason('https://[2606:4700::1111]/a', policy),
    '2606:4700::1111 is not on the egress allowlist.',
  );
  assert.equal(egressBlockedReason('not a url', policy), undefined);
});
