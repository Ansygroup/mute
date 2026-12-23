#!/usr/bin/env node
// A new test changes a capability's count, and the published page is built from the catalog in
// docs/capabilities/catalog.json, so the two cannot drift.
//
// This used to regenerate the catalog and then fail on the change it had just made. That made the
// second run green because the first run had rewritten the file, so anyone who re-ran instead of
// reading walked away with an uncommitted catalog and a green that was not true: two pull requests
// tonight were missing their regenerated catalog for exactly that reason. A check does not write.
// It fails, names the command that regenerates, and leaves the tree as it found it, so a green can
// only mean the file in the commit is the file the check read.
import { execFileSync } from 'node:child_process';

try {
  execFileSync(process.execPath, ['scripts/capability-check.mjs'], { stdio: 'inherit' });
} catch {
  console.error(
    'capability-check: the catalog or the capabilities page is out of date. Run `node scripts/capability-check.mjs --write`, commit what it changes, and run the check again.',
  );
  process.exit(1);
}
