import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { trustSystemCertificates } from './system-certificates.mjs';

process.parentPort?.postMessage({ type: 'nod-starting', step: 'loading' });
trustSystemCertificates();

// The packaged app carries one built file, so the launch does not spend its first seconds
// turning TypeScript into JavaScript; measured at 2,683 ms of a 3,121 ms boot, 86% of it.
//
// What decides between the two is an explicit signal, not whether a file happens to exist. The
// bundle is gitignored and survives in any checkout that has been packaged once, so "does the bundle
// exist" answered yes on a machine where someone was editing the source - and the run executed the
// last build instead of the edit, which looks exactly like a fix that did not work. desktop:dev sets
// MUTE_ENGINE_SOURCE=1 and pays the transform on purpose; everything else takes the bundle when
// there is one.
const bundle = fileURLToPath(new URL('../../src/server/index.bundle.mjs', import.meta.url));
const fromSource = process.env.MUTE_ENGINE_SOURCE === '1';
if (fromSource || !existsSync(bundle)) {
  const { register } = await import('tsx/esm/api');
  register();
  await import('../../src/server/index.ts');
} else {
  process.setSourceMapsEnabled(true);
  await import(bundle);
}
