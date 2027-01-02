#!/usr/bin/env node
// Proves a behaviour check can fail.
//
// A check that has only ever been green is a claim, not a check: it reads as coverage whether or
// not it looks at anything. Each entry below removes one behaviour from the product and requires
// the matching check to go red. If a mutation leaves its check green, the check does not test that
// behaviour and the run exits 1.
//
//   node scripts/behaviour-red.mjs            every mutation
//   node scripts/behaviour-red.mjs proof.digests
//
// The file is restored in a finally block, so an interrupted run leaves the tree as it found it.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';

const mutations = {
  'proof.digests': {
    file: 'src/server/receipt.ts',
    check: 'tests/behaviour-proof.test.ts',
    removes: 'the digest comparison, so a receipt edited after signing still verifies',
    find: '    if (digests[path] !== fieldDigest(body, path))',
    replace: '    if (false && digests[path] !== fieldDigest(body, path))',
  },
  'proof.evidence': {
    file: 'src/server/receipt.ts',
    check: 'tests/behaviour-proof.test.ts',
    removes: 'the evidence check, so a receipt with nothing behind it verifies',
    find: "  if (!body.evidence || typeof body.evidence !== 'object')",
    replace: '  if (false)',
  },
};

const only = process.argv[2];
const names = only ? [only] : Object.keys(mutations);
let bad = 0;
for (const name of names) {
  const mutation = mutations[name];
  if (!mutation) {
    console.error(`unknown mutation ${name}; known: ${Object.keys(mutations).join(', ')}`);
    process.exit(2);
  }
  const original = readFileSync(mutation.file, 'utf8');
  if (original.split(mutation.find).length !== 2) {
    console.error(`${name}: the line to mutate is not in ${mutation.file} exactly once`);
    bad += 1;
    continue;
  }
  try {
    writeFileSync(mutation.file, original.replace(mutation.find, mutation.replace));
    const run = spawnSync(process.execPath, ['--test', mutation.check], { encoding: 'utf8' });
    const output = `${run.stdout ?? ''}${run.stderr ?? ''}`;
    const failed = Number(/# fail (\d+)/.exec(output)?.[1] ?? 0);
    const passed = Number(/# pass (\d+)/.exec(output)?.[1] ?? 0);
    if (run.status === 0 || failed === 0) {
      console.error(`GREEN under ${name}: ${mutation.check} does not test ${mutation.removes}`);
      bad += 1;
    } else {
      console.log(
        `red as required: ${name} removes ${mutation.removes}; ` +
          `${failed} of ${failed + passed} cases failed`,
      );
    }
  } finally {
    writeFileSync(mutation.file, original);
  }
}
process.exit(bad === 0 ? 0 : 1);
