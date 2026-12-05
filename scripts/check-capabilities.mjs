#!/usr/bin/env node
// A new test changes a capability's count, and the published page is built from the catalog in
// Docs/capabilities/catalog.json, so the two cannot drift. Regenerate the catalog, then fail when
// The regeneration changed it, so the regenerated file travels with the test that changed the count.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const paths = ['docs/capabilities/catalog.json', 'docs/public/capabilities/index.html'];
const before = paths.map((path) => readFileSync(path, 'utf8'));
execFileSync(process.execPath, ['scripts/capability-check.mjs', '--write'], { stdio: 'inherit' });
const changed = paths.filter((path, index) => readFileSync(path, 'utf8') !== before[index]);
if (!changed.length) process.exit(0);
console.error(
  `capability-check: ${changed.join(', ')} was out of date and has been regenerated. Add the regenerated file to your commit and run the check again.`,
);
process.exit(1);
