// Stage A of the initiative layer: one map decides what may run with nobody watching.
// Design: /workspace/mute/initiative-layer-design.md section 6, ticket A1.
//
// The map is closed by default - anything it does not recognise is the owner's to approve - and it
// Must cover every tool the registry declares, or a tool added later would run on a default nobody
// Chose. The hard list is a property of the tool, so no watcher and no prompt can promote one.

import assert from 'node:assert/strict';
import test from 'node:test';
import { classificationOf, isClassified, mayRunUnattended } from '../src/server/autonomy.ts';
import { toolDefinitions } from '../src/runtime/tools.ts';

const registered = Object.keys(toolDefinitions);

/**
 * The eight families that always stop for the owner (design section 2), each with the tools in this
 * Registry that belong to it. Names, not patterns: a pattern that matched "projects" or
 * "proactive_issue" would report Mute's own project memory and its own matter record as external
 * Writes, and a test that cries wolf gets edited until it passes.
 */
const hardList: Array<{ family: string; tools: string[] }> = [
  { family: 'send to a person', tools: ['send_message', 'react_to_message', 'ask_user'] },
  { family: 'purchase, booking, payment', tools: ['pay'] },
  { family: 'publish, deploy, release, visibility', tools: ['delegate_land'] },
  { family: 'delete or overwrite owner data', tools: ['files'] },
  { family: 'credential or account change', tools: ['sign_in', 'manage_apps'] },
  { family: 'external write a third party sees', tools: ['share_file'] },
  { family: 'spending credits or plan allowance', tools: ['pay'] },
  { family: 'an effect that cannot be verified', tools: ['computer'] },
];

test('every registered tool carries a classification somebody chose', () => {
  const unclassified = registered.filter((name) => !isClassified(name));
  assert.deepEqual(
    unclassified,
    [],
    'a tool registered without an entry in autonomy.ts would run on a default nobody chose',
  );
});

test('a tool the map does not know is the owner to approve', () => {
  assert.equal(classificationOf('a_tool_added_tomorrow'), 'owner');
  assert.equal(mayRunUnattended('a_tool_added_tomorrow'), false);
});

test('every classification is one of the three words', () => {
  for (const name of registered) {
    assert.ok(
      ['unattended', 'owner', 'never'].includes(classificationOf(name) ?? ''),
      `${name} resolved to ${classificationOf(name)}`,
    );
  }
});

test('the hard list never runs unattended', () => {
  const offenders: string[] = [];
  for (const { family, tools } of hardList) {
    for (const name of tools) {
      assert.ok(isClassified(name), `${name} is on the hard list and is missing from the map`);
      if (classificationOf(name) === 'unattended') offenders.push(`${name} (${family})`);
    }
  }
  assert.deepEqual(offenders, [], 'these would run with nobody watching');
});

test('mayRunUnattended is true for exactly the unattended tools', () => {
  for (const name of registered) {
    assert.equal(mayRunUnattended(name), classificationOf(name) === 'unattended', name);
  }
});

// The desktop hand: seeing the screen is reading.
// Everything that moves the pointer, types, draws or ends a session reaches outside the turn.
test('the desktop tools are classified the way the hand needs', () => {
  assert.equal(classificationOf('desktop_observe'), 'unattended');
  assert.equal(classificationOf('session_status'), 'unattended');
  for (const tool of ['desktop_act', 'overlay_annotate', 'session_resume', 'session_stop'])
    assert.equal(classificationOf(tool), 'owner', tool);
});
