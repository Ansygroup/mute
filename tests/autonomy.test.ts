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
