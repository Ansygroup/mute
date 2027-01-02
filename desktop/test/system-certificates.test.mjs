import assert from 'node:assert/strict';
import test from 'node:test';
import { X509Certificate } from 'node:crypto';
import { getCACertificates } from 'node:tls';
import { trustSystemCertificates } from '../main/system-certificates.mjs';

// The system store is read once at startup and every entry that survives is trusted for the life
// of the app. A certificate whose bytes cannot be parsed was kept: the filter answered "still
// valid" for a certificate it could not read. An unreadable certificate is not a valid one, and
// it was being added to the default store, so every connection trusted something nobody could
// inspect.

function readable() {
  return getCACertificates('default').find((cert) => {
    try {
      return new X509Certificate(cert).validToDate.getTime() > Date.now();
    } catch {
      return false;
    }
  });
}

const fingerprint = (cert) => new X509Certificate(cert).fingerprint256;

test('a system certificate that cannot be read is refused and named, not trusted', () => {
  const good = readable();
  assert.ok(good, 'this node ships at least one readable, unexpired default certificate');
  const garbage = 'this is not a certificate';
  const warnings = [];
  let installed;
  const result = trustSystemCertificates(
    {
      getCACertificates: (type) => (type === 'system' ? [good, garbage] : getCACertificates(type)),
      setDefaultCACertificates: (certs) => {
        installed = certs;
      },
    },
    { warn: (line) => warnings.push(line) },
  );

  assert.ok(installed, 'the store was written');
  assert.ok(
    installed.some((cert) => fingerprint(cert) === fingerprint(good)),
    'the readable certificate is still trusted',
  );
  assert.ok(!installed.includes(garbage), 'the unreadable certificate is not trusted');
  assert.equal(result.refused.length, 1);
  assert.match(warnings.join('\n'), /refusing unreadable system certificate [0-9a-f]{16}/);
});

test('an unreadable certificate alone leaves the default store untouched', () => {
  let written = false;
  const result = trustSystemCertificates(
    {
      getCACertificates: (type) => (type === 'system' ? ['nope'] : getCACertificates(type)),
      setDefaultCACertificates: () => {
        written = true;
      },
    },
    { warn: () => {} },
  );
  assert.equal(written, false);
  assert.equal(result.trusted, 0);
  assert.equal(result.refused.length, 1);
});
