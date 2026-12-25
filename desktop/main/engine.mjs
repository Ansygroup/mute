import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { trustSystemCertificates } from './system-certificates.mjs';

process.parentPort?.postMessage({ type: 'nod-starting', step: 'loading' });
trustSystemCertificates();

// The packaged app carries one built file, so the launch does not spend its first seconds
// turning TypeScript into JavaScript; measured at 2,683 ms of a 3,121 ms boot, 86% of it.
// A development checkout has no bundle and keeps the transform.
const bundle = fileURLToPath(new URL('../../src/server/index.bundle.mjs', import.meta.url));
if (existsSync(bundle)) {
  process.setSourceMapsEnabled(true);
  await import(bundle);
} else {
  const { register } = await import('tsx/esm/api');
  register();
  await import('../../src/server/index.ts');
}
