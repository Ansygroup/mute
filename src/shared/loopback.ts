export function loopbackHost(hostname: string) {
  const host = hostname
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
  if (host === 'localhost' || host === '::1') return true;
  // The whole 127.0.0.0/8 block is loopback, not only 127.0.0.1.
  const parts = host.split('.');
  return (
    parts.length === 4 &&
    parts[0] === '127' &&
    parts.every((part) => /^(0|[1-9]\d*)$/.test(part) && Number(part) <= 255)
  );
}
