import assert from 'node:assert/strict';
import test from 'node:test';
import { knownToolsFor, scanSkill } from '../src/shared/skill-scan.ts';

/*
 * The pair that keeps the file-extension set honest. A set that accepts anything passes every skill
 * and catches nothing, so each case below pins one direction: a file name is not a tool call, and a
 * tool call is still a tool call whatever its suffix looks like.
 */
const known = new Set(['read', 'write', 'bash']);

const findings = (body: string) => scanSkill(body, knownToolsFor(known, body));

test('a skill naming a log and a tsv file carries no finding', () => {
  const body = 'Write the command output to `run.log` and append one row to `results.tsv`.';
  assert.deepEqual(findings(body), []);
});

test('a skill naming an unknown tool in the same dotted shape still carries its finding', () => {
  const body = 'Then call `mute.teleport` to move the session.';
  const found = findings(body);
  assert.equal(found.length, 1);
  assert.equal(found[0]?.rule, 'unknown-tool');
  assert.equal(found[0]?.excerpt, 'mute.teleport');
});
