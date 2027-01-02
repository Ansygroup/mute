import { createHash, X509Certificate } from 'node:crypto';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';

// A system certificate whose bytes cannot be parsed is not evidence that it is valid. Keeping it
// means every connection trusts a certificate nobody could inspect; refusing it means a host may
// fail to verify a connection that would otherwise have worked, and the refusal is named so the
// cause is not a mystery. The store is read once at startup, so this runs without throwing.
function nameOf(cert) {
  try {
    return createHash('sha256').update(cert).digest('hex').slice(0, 16);
  } catch {
    return '(unreadable)';
  }
}

export function trustSystemCertificates(
  tls = { getCACertificates, setDefaultCACertificates },
  { warn = console.warn } = {},
) {
  const now = Date.now();
  const refused = [];
  const system = tls.getCACertificates('system').filter((cert) => {
    let expires;
    try {
      expires = new X509Certificate(cert).validToDate.getTime();
    } catch (cause) {
      refused.push({
        name: nameOf(cert),
        reason: cause instanceof Error ? cause.message : String(cause),
      });
      return false;
    }
    return expires > now;
  });
  for (const { name, reason } of refused)
    warn(`[certificates] refusing unreadable system certificate ${name}: ${reason}`);
  if (!system.length) return { trusted: 0, refused };
  tls.setDefaultCACertificates([...new Set([...tls.getCACertificates('default'), ...system])]);
  return { trusted: system.length, refused };
}
