// Behaviour 1: Mute starts without asking, and asks only about the things that do not come back -
// money, speaking in the owner's name, an account change, and what it cannot verify afterwards.
//
// This check is red on main today, on purpose. The autonomy map in src/server/autonomy.ts decides
// what may run with nobody watching, but the thing it needs - whether a tool reaches another
// person, moves money, publishes or changes an account - is not declared anywhere a check can
// read. The only thing holding those tools out is a list of names in tests/autonomy.test.ts, and a
// list of names cannot see the tool somebody adds tomorrow under a name it does not know.
//
// The floor is `sideEffect` on ToolClassification: `unattended` requires `none`, whatever the
// tool is called. It cannot derive the whole map - `flights` is unattended and `web_search` is the
// owner's although both only reach the network, because the map carries exposure as well as effect
// - so a `none` tool may still be the owner's, and that half stays policy.

import assert from 'node:assert/strict';
import test from 'node:test';
import { toolClassifications, type ToolClassification } from '../src/shared/tool-classification.ts';
import { classificationOf } from '../src/server/autonomy.ts';

type Declared = ToolClassification & { sideEffect?: string };
const declaredEffects = ['none', 'reaches', 'spends', 'changes'];
type Classify = (name: string) => string | undefined;

/** Tools whose own declaration reaches outside the turn and may still run unwatched. */
function unwatchedReachers(
  classifications: Record<string, Declared>,
  classify: Classify,
): string[] {
  return Object.entries(classifications)
    .filter(([, declared]) => declared.sideEffect !== 'none')
    .filter(([name]) => classify(name) === 'unattended')
    .map(([name]) => name);
}

/** Tools whose surface says nothing about whether they reach another person. */
function undeclared(classifications: Record<string, Declared>): string[] {
  return Object.entries(classifications)
    .filter(([, declared]) => !declaredEffects.includes(declared.sideEffect ?? ''))
    .map(([name]) => name);
}

test('every tool declares whether it reaches another person', () => {
  assert.deepEqual(
    undeclared(toolClassifications as Record<string, Declared>),
    [],
    'without that declaration, the only thing keeping these out of unattended use is a list of names',
  );
});

test('no tool that reaches another person may run with nobody watching', () => {
  const offenders = unwatchedReachers(toolClassifications as Record<string, Declared>, (name) =>
    classificationOf(name),
  );
  assert.deepEqual(offenders, [], 'these would reach outside the turn with nobody watching');
});

test('the check itself: a declared sender classified unattended is an offender', () => {
  const fixture = {
    send_message: {
      network: false,
      web: false,
      delimited: false,
      browser: false,
      parallel: false,
      sideEffect: 'reaches',
    },
    flights: {
      network: true,
      web: false,
      delimited: true,
      browser: false,
      parallel: true,
      sideEffect: 'none',
    },
  } satisfies Record<string, Declared>;
  const classify = (name: string) => (name === 'send_message' ? 'unattended' : 'owner');
  assert.deepEqual(unwatchedReachers(fixture, classify), ['send_message']);
});

test('the check itself: the same sender classified owner is not an offender', () => {
  const fixture = {
    send_message: {
      network: false,
      web: false,
      delimited: false,
      browser: false,
      parallel: false,
      sideEffect: 'reaches',
    },
  } satisfies Record<string, Declared>;
  assert.deepEqual(
    unwatchedReachers(fixture, () => 'owner'),
    [],
  );
});
