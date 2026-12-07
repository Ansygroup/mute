import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { resolve } from 'node:path';

/*
 * The capability list is the only thing that makes "mute can do X" checkable.
 * An entry is either proven by a test that runs in the check, or it says out
 * loud that it is unverified and why. A claim with nothing under it fails here,
 * which is the point: a sentence in a document is not evidence.
 */
const contract = JSON.parse(
  await readFile(resolve(import.meta.dirname, '../capabilities/agent-loop.json'), 'utf8'),
) as {
  capabilities: {
    id: string;
    statement: string;
    status: string;
    reason: string | null;
    evidence: { test: string; name: string } | null;
  }[];
};

test('every capability is either proven by a test in this repository or marked unverified', async () => {
  assert.ok(contract.capabilities.length >= 8, 'the list lost entries');
  const ids = new Set<string>();
  for (const capability of contract.capabilities) {
    assert.equal(ids.has(capability.id), false, `duplicate id ${capability.id}`);
    ids.add(capability.id);
    assert.ok(capability.statement.trim().length > 10, `${capability.id} has no statement`);
    if (capability.status === 'verified') {
      assert.ok(capability.evidence, `${capability.id} claims verified with no evidence`);
      const source = await readFile(
        resolve(import.meta.dirname, '..', capability.evidence.test),
        'utf8',
      );
      assert.ok(
        source.includes(capability.evidence.name),
        `${capability.id} names a test that is not in ${capability.evidence.test}`,
      );
      continue;
    }
    assert.equal(capability.status, 'unverified', `${capability.id} has an unknown status`);
    assert.equal(capability.evidence, null, `${capability.id} is unverified but carries evidence`);
    assert.ok(
      (capability.reason ?? '').trim().length > 10,
      `${capability.id} is unverified with no reason`,
    );
  }
});
